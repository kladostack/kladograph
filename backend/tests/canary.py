"""Stubbed AWS responses with a marker in every secret field.

``session()`` is a real ``AccountSession`` on real boto3 clients, so the request,
the parser, and the logging are botocore's own. Only the network is replaced.
VPN connections and every Direct Connect call answer with raw bytes, built the way
the service encodes them. Every other call answers with nothing.
"""
from __future__ import annotations

import json
import struct
from typing import Any

import boto3
from botocore.awsrequest import AWSResponse
from botocore.model import ListShape, MapShape, ServiceModel, Shape, StructureShape

from collector.aws.fetch import AccountSession
from collector.aws.response_filter import PARSED_MEMBERS

# In every field that must not be read. No real secret looks like this.
MARKER = "canary-placeholder"
ACCOUNT = "111111111111"
REGION = "us-east-1"
VPN_ID = "vpn-canary"

_VPN_BODY = f"""<DescribeVpnConnectionsResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/">
<vpnConnectionSet><item>
<vpnConnectionId>{VPN_ID}</vpnConnectionId><state>available</state>
<customerGatewayId>cgw-canary</customerGatewayId><vpnGatewayId>vgw-canary</vpnGatewayId>
<customerGatewayConfiguration>{MARKER}-device-configuration</customerGatewayConfiguration>
<options><staticRoutesOnly>true</staticRoutesOnly><tunnelOptionSet><item>
<outsideIpAddress>192.0.2.1</outsideIpAddress><preSharedKey>{MARKER}-tunnel-key</preSharedKey>
</item></tunnelOptionSet></options>
<tagSet><item><key>Name</key><value>edge</value></item>
<item><key>vpn-password</key><value>{MARKER}-tag</value></item></tagSet>
</item></vpnConnectionSet></DescribeVpnConnectionsResponse>""".encode()


def _filled(shape: Shape, secret: bool, allowed: dict[str, frozenset[str]]) -> Any:
    """A value for every field of a response shape. ``secret`` ones hold the marker."""
    if isinstance(shape, StructureShape):
        keep = allowed.get(shape.name, frozenset())
        body = {name: _filled(m, secret or name not in keep, allowed) for name, m in shape.members.items()}
        # A field botocore does not know yet.
        return {**body, "addedLater": f"{MARKER}-{shape.name}"}
    if isinstance(shape, ListShape):
        return [_filled(shape.member, secret, allowed)]
    if isinstance(shape, MapShape):
        return {MARKER if secret else "key": _filled(shape.value, secret, allowed)}
    if shape.type_name == "string":
        return f"{MARKER}-{shape.name}" if secret else "placeholder"
    if shape.type_name == "blob":
        return f"{MARKER}-{shape.name}".encode()
    if shape.type_name == "boolean":
        return True
    return 1


def direct_connect_answer(model: ServiceModel, operation: str) -> dict[str, Any]:
    """A full response of one Direct Connect call. ``model`` is botocore's own."""
    body = _filled(model.operation_model(operation).output_shape, False, PARSED_MEMBERS["directconnect"])
    # One page, or a paginator would ask for the next one forever.
    body.pop("nextToken", None)
    return body


def _cbor(value: Any) -> bytes:
    def head(major: int, size: int) -> bytes:
        return bytes([major << 5 | 26]) + struct.pack(">I", size)

    if isinstance(value, bool):
        return b"\xf5" if value else b"\xf4"
    if isinstance(value, int):
        return head(0, value)
    if isinstance(value, bytes):
        return head(2, len(value)) + value
    if isinstance(value, str):
        return head(3, len(value.encode())) + value.encode()
    if isinstance(value, list):
        return head(4, len(value)) + b"".join(map(_cbor, value))
    return head(5, len(value)) + b"".join(_cbor(k) + _cbor(v) for k, v in value.items())


class _Raw:
    def __init__(self, body: bytes) -> None:
        self._body = body

    def stream(self, *_args: Any, **_kwargs: Any):
        yield self._body


class _OneAccount:
    """A session source with the one stubbed account."""

    mode = "server"

    def __init__(self, session: AccountSession) -> None:
        self._session = session

    def account_ids(self) -> list[str]:
        return [ACCOUNT]

    def session_for(self, _account_id: str) -> AccountSession:
        return self._session


class Aws:
    """Answers every request of one session, and remembers what was asked."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        # Raw answers sent, so a test can tell that the markers really arrived.
        self.sent: list[bytes] = []
        self.boto = boto3.session.Session(
            aws_access_key_id="placeholder", aws_secret_access_key="placeholder", region_name=REGION
        )
        loader = self.boto._session.get_component("data_loader")
        # Copied before a client can filter it.
        raw = json.loads(json.dumps(loader.load_service_model("directconnect", "service-2")))
        self.direct_connect = ServiceModel(raw, "directconnect")
        self.boto.events.register_first("before-call", self._nothing)
        self.boto.events.register_first("before-send", self._answer)

    def session(self) -> AccountSession:
        return AccountSession(self.boto, ACCOUNT, "canary")

    def source(self) -> _OneAccount:
        return _OneAccount(self.session())

    def _nothing(self, model: Any, **_: Any) -> Any:
        service = model.service_model.service_name
        self.calls.append(f"{service}:{model.name}")
        if service == "directconnect" or model.name == "DescribeVpnConnections":
            return None  # Goes on to _answer, through botocore's parser.
        return AWSResponse("", 200, {}, _Raw(b"")), {}

    def _answer(self, request: Any, event_name: str, **_: Any) -> AWSResponse:
        service, operation = event_name.split(".")[1:]
        headers = {}
        if operation == "DescribeVpnConnections":
            body = _VPN_BODY
        elif service == "direct-connect":
            answer = direct_connect_answer(self.direct_connect, operation)
            if self.direct_connect.resolved_protocol == "smithy-rpc-v2-cbor":
                body, headers = _cbor(answer), {"smithy-protocol": "rpc-v2-cbor"}
            else:
                body = json.dumps(answer, default=bytes.decode).encode()
        else:
            raise AssertionError(f"{event_name} would have reached the network")
        self.sent.append(body)
        return AWSResponse(request.url, 200, headers, _Raw(body))
