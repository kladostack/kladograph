"""No log level may print a provider response body: it can hold a secret."""
from __future__ import annotations

import logging

import boto3
import pytest
from botocore.awsrequest import AWSResponse

MARKER = "placeholder-pre-shared-key"
BODY = f"""<DescribeVpnConnectionsResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/">
<vpnConnectionSet><item><vpnConnectionId>vpn-1</vpnConnectionId>
<customerGatewayConfiguration>{MARKER}</customerGatewayConfiguration>
</item></vpnConnectionSet></DescribeVpnConnectionsResponse>""".encode()


class _Raw:
    def stream(self, *_args, **_kwargs):
        yield BODY


@pytest.fixture
def clean_loggers():
    """Undo what configure_logging sets, for the other tests."""
    names = (None, "botocore")
    levels = {name: logging.getLogger(name).level for name in names}
    yield
    for name, level in levels.items():
        logging.getLogger(name).setLevel(level)


@pytest.mark.parametrize("level", ["DEBUG", "debug", "INFO", "NOTSET"])
def test_a_response_body_is_never_logged(level, caplog, clean_loggers):
    from collector.__main__ import configure_logging

    configure_logging(level)
    # basicConfig keeps an existing root handler's level, as pytest installs one.
    logging.getLogger().setLevel(level.upper())

    client = boto3.client(
        "ec2", region_name="eu-central-1", aws_access_key_id="placeholder", aws_secret_access_key="placeholder"
    )
    client.meta.events.register(
        "before-send.ec2.*", lambda request, **_: AWSResponse(request.url, 200, {}, _Raw())
    )
    vpns = client.describe_vpn_connections()["VpnConnections"]

    # The call really went through the parser that would log the body.
    assert vpns[0]["CustomerGatewayConfiguration"] == MARKER
    assert MARKER not in caplog.text
