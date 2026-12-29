"""Local JSON copies of AWS describe items, without secrets.

``python -m collector --dump`` writes one file per item and does not
open Memgraph. ``python -m collector --feed-local --update`` reads those files back,
builds the graph with ``collect()``, and upserts it without deleting
existing rows. ``--feed-local --reset`` uses the scan writer and deletes
that account's rows missing from the files. A normal scan does not
construct this sink, so it does not write files.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any

from .fetch import GLOBAL_SAMPLE_REGION, WAF_SCOPE_CLOUDFRONT, AccountSession
from .sample_fields import safe_item

logger = logging.getLogger(__name__)



def samples_dir() -> Path:
    """``SAMPLES_DIR``, relative to the working directory unless absolute."""
    from common.config import get_settings

    return Path(get_settings().samples_dir).expanduser().resolve()


def accounts_file() -> Path:
    """``ACCOUNTS_FILE``, relative to the working directory unless absolute."""
    from common.config import get_settings

    return Path(get_settings().accounts_file).expanduser().resolve()


# Keep ids readable. Replace characters that are unsafe in a file name.
_UNSAFE = re.compile(r"[^A-Za-z0-9._-]+")

# Longest name first so TransitGatewayRoute is not read as TransitGateway.
_SAMPLE_TYPES: tuple[str, ...] = tuple(
    sorted(
        (
            "Account",
            "ApiGateway",
            "ApiGatewayHttpStage",
            "ApiGatewayIntegration",
            "ApiGatewayResource",
            "ApiGatewayRoute",
            "ApiGatewayStage",
            "ApiGatewayVpcLink",
            "AvailabilityZone",
            "CloudFront",
            "CustomerGateway",
            "DirectConnectConnection",
            "DirectConnectGateway",
            "DirectConnectGatewayAssociation",
            "DirectConnectLag",
            "DirectConnectVif",
            "InternetGateway",
            "LoadBalancer",
            "NatGateway",
            "NetworkAcl",
            "NetworkInterface",
            "PrefixList",
            "PrefixListEntries",
            "RouteTable",
            "SecurityGroup",
            "SecurityGroupVpcAssociation",
            "ShieldProtection",
            "ShieldSubscription",
            "Subnet",
            "TgwRouteTable",
            "TransitGateway",
            "TransitGatewayAttachment",
            "TransitGatewayPeeringAttachment",
            "TransitGatewayRoute",
            "TransitGatewayRouteTablePropagation",
            "Vpc",
            "VpcEndpoint",
            "VpcPeeringConnection",
            "VpnConnection",
            "VpnGateway",
            "WafWebAcl",
            "WafWebAclResources",
        ),
        key=len,
        reverse=True,
    )
)

# Unfiltered describe/list calls. Filtered calls are methods on SampleClient.
_LIST_CALLS: dict[tuple[str, str], tuple[str, str]] = {
    ("ec2", "describe_availability_zones"): ("AvailabilityZone", "AvailabilityZones"),
    ("ec2", "describe_vpcs"): ("Vpc", "Vpcs"),
    ("ec2", "describe_subnets"): ("Subnet", "Subnets"),
    ("ec2", "describe_vpc_peering_connections"): (
        "VpcPeeringConnection",
        "VpcPeeringConnections",
    ),
    ("ec2", "describe_transit_gateways"): ("TransitGateway", "TransitGateways"),
    ("ec2", "describe_transit_gateway_attachments"): (
        "TransitGatewayAttachment",
        "TransitGatewayAttachments",
    ),
    ("ec2", "describe_transit_gateway_peering_attachments"): (
        "TransitGatewayPeeringAttachment",
        "TransitGatewayPeeringAttachments",
    ),
    ("ec2", "describe_internet_gateways"): ("InternetGateway", "InternetGateways"),
    ("ec2", "describe_nat_gateways"): ("NatGateway", "NatGateways"),
    ("ec2", "describe_vpn_gateways"): ("VpnGateway", "VpnGateways"),
    ("ec2", "describe_customer_gateways"): ("CustomerGateway", "CustomerGateways"),
    ("ec2", "describe_vpn_connections"): ("VpnConnection", "VpnConnections"),
    ("ec2", "describe_route_tables"): ("RouteTable", "RouteTables"),
    ("ec2", "describe_network_acls"): ("NetworkAcl", "NetworkAcls"),
    ("ec2", "describe_security_groups"): ("SecurityGroup", "SecurityGroups"),
    ("ec2", "describe_security_group_vpc_associations"): (
        "SecurityGroupVpcAssociation",
        "SecurityGroupVpcAssociations",
    ),
    ("ec2", "describe_network_interfaces"): ("NetworkInterface", "NetworkInterfaces"),
    ("ec2", "describe_managed_prefix_lists"): ("PrefixList", "PrefixLists"),
    ("ec2", "describe_vpc_endpoints"): ("VpcEndpoint", "VpcEndpoints"),
    ("elbv2", "describe_load_balancers"): ("LoadBalancer", "LoadBalancers"),
    ("directconnect", "describe_connections"): ("DirectConnectConnection", "connections"),
    ("directconnect", "describe_lags"): ("DirectConnectLag", "lags"),
    ("directconnect", "describe_virtual_interfaces"): ("DirectConnectVif", "virtualInterfaces"),
}


def sanitize_filename_part(value: str) -> str:
    cleaned = _UNSAFE.sub("-", value).strip("-")
    return cleaned or "item"


def sample_filename(account_id: str, resource_type: str, item_id: str) -> str:
    """``{accountId}-{ResourceType}-{idOrName}.json`` with an unsafe-character pass."""
    return (
        f"{sanitize_filename_part(account_id)}-"
        f"{sanitize_filename_part(resource_type)}-"
        f"{sanitize_filename_part(item_id)}.json"
    )


def resource_type_from_filename(account_id: str, filename: str) -> str | None:
    """Return the sample type encoded in ``{account}-{Type}-{id}.json``."""
    prefix = f"{sanitize_filename_part(account_id)}-"
    if not filename.startswith(prefix) or not filename.endswith(".json"):
        return None
    rest = filename[len(prefix) : -len(".json")]
    for resource_type in _SAMPLE_TYPES:
        token = f"{sanitize_filename_part(resource_type)}-"
        if rest.startswith(token):
            return resource_type
    return None


def _json_default(value: Any) -> str:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    # WAF returns byte-match search strings as blobs.
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).decode("utf-8", "replace")
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")


def _account_prefix(account_id: str) -> str:
    return f"{sanitize_filename_part(account_id)}-"


def _filter_values(filters: list[dict[str, Any]] | None, name: str) -> set[str] | None:
    if not filters:
        return None
    for item in filters:
        if item.get("Name") == name:
            return {str(value) for value in item.get("Values") or []}
    return None


class SampleSink:
    """Overwrite one JSON file per describe item. Never deletes other accounts."""

    def __init__(self, account_id: str, directory: Path | None = None) -> None:
        self.account_id = account_id
        self.directory = directory if directory is not None else samples_dir()
        self.written = 0
        self.written_paths: set[Path] = set()

    def record(self, resource_type: str, item_id: str, region: str, item: dict[str, Any]) -> None:
        if not item_id:
            return
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self.directory / sample_filename(self.account_id, resource_type, item_id)
        body = safe_item(resource_type, item)
        body["accountId"] = self.account_id
        body["region"] = region
        path.write_text(
            json.dumps(body, default=_json_default, indent=2) + "\n",
            encoding="utf-8",
        )
        self.written += 1
        self.written_paths.add(path.resolve())

    def discard_stale(self) -> int:
        """Delete this account's sample files that this run did not write.

        Call this only after a finished dump. An interrupted dump leaves the
        previous files in place.
        """
        if not self.directory.is_dir():
            return 0
        removed = 0
        prefix = _account_prefix(self.account_id)
        for path in self.directory.glob(f"{prefix}*.json"):
            if path.resolve() in self.written_paths:
                continue
            path.unlink()
            removed += 1
        return removed


class SampleClient:
    """Describe/list stand-in. ``can_paginate`` is false; one response holds every item."""

    def __init__(
        self,
        service: str,
        region: str,
        items: dict[tuple[str, str], list[dict[str, Any]]],
    ) -> None:
        self.service = service
        self.region = region
        self._items = items

    def can_paginate(self, _method: str) -> bool:
        return False

    def _rows(self, resource_type: str, region: str | None = None) -> list[dict[str, Any]]:
        key = (self.region if region is None else region, resource_type)
        return list(self._items.get(key, []))

    def list_distributions(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "cloudfront":
            raise AttributeError("list_distributions")
        return {"DistributionList": {"Items": self._rows("CloudFront", region="global")}}

    def describe_transit_gateway_route_tables(
        self, Filters: list[dict[str, Any]] | None = None, **_kwargs: Any
    ) -> dict[str, Any]:
        if self.service != "ec2":
            raise AttributeError("describe_transit_gateway_route_tables")
        rows = self._rows("TgwRouteTable")
        wanted = _filter_values(Filters, "transit-gateway-id")
        if wanted is not None:
            rows = [row for row in rows if str(row.get("TransitGatewayId")) in wanted]
        return {"TransitGatewayRouteTables": rows}

    def get_transit_gateway_route_table_propagations(
        self, TransitGatewayRouteTableId: str, **_kwargs: Any
    ) -> dict[str, Any]:
        if self.service != "ec2":
            raise AttributeError("get_transit_gateway_route_table_propagations")
        rows = [
            row
            for row in self._rows("TransitGatewayRouteTablePropagation")
            if row.get("TransitGatewayRouteTableId") == TransitGatewayRouteTableId
        ]
        return {"TransitGatewayRouteTablePropagations": rows}

    def get_managed_prefix_list_entries(self, PrefixListId: str, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "ec2":
            raise AttributeError("get_managed_prefix_list_entries")
        for row in self._rows("PrefixListEntries"):
            if row.get("PrefixListId") == PrefixListId:
                return {"Entries": row.get("Entries") or []}
        return {"Entries": []}

    def search_transit_gateway_routes(
        self, TransitGatewayRouteTableId: str, **_kwargs: Any
    ) -> dict[str, Any]:
        if self.service != "ec2":
            raise AttributeError("search_transit_gateway_routes")
        rows = [
            row
            for row in self._rows("TransitGatewayRoute")
            if row.get("TransitGatewayRouteTableId") == TransitGatewayRouteTableId
        ]
        return {"Routes": rows}

    def get_rest_apis(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigateway":
            raise AttributeError("get_rest_apis")
        rows = [row for row in self._rows("ApiGateway") if "id" in row and "ApiId" not in row]
        return {"items": rows}

    def get_resources(self, restApiId: str, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigateway":
            raise AttributeError("get_resources")
        rows = [row for row in self._rows("ApiGatewayResource") if row.get("restApiId") == restApiId]
        return {"items": rows}

    def get_vpc_links(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigateway":
            raise AttributeError("get_vpc_links")
        return {"items": self._rows("ApiGatewayVpcLink")}

    def get_integrations(self, ApiId: str, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigatewayv2":
            raise AttributeError("get_integrations")
        rows = [row for row in self._rows("ApiGatewayIntegration") if row.get("ApiId") == ApiId]
        return {"Items": rows}

    def get_apis(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigatewayv2":
            raise AttributeError("get_apis")
        rows = [row for row in self._rows("ApiGateway") if "ApiId" in row]
        return {"Items": rows}

    def get_routes(self, ApiId: str, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "apigatewayv2":
            raise AttributeError("get_routes")
        rows = [row for row in self._rows("ApiGatewayRoute") if row.get("ApiId") == ApiId]
        return {"Items": rows}

    def get_stages(
        self,
        restApiId: str | None = None,
        ApiId: str | None = None,
        **_kwargs: Any,
    ) -> dict[str, Any]:
        if self.service == "apigatewayv2":
            rows = [row for row in self._rows("ApiGatewayHttpStage") if row.get("ApiId") == ApiId]
            return {"Items": rows}
        if self.service == "apigateway":
            rows = [row for row in self._rows("ApiGatewayStage") if row.get("restApiId") == restApiId]
            return {"item": rows}
        raise AttributeError("get_stages")

    def _web_acl_rows(self, scope: str | None) -> list[dict[str, Any]]:
        if self.service != "wafv2":
            raise AttributeError("wafv2")
        region = GLOBAL_SAMPLE_REGION if scope == WAF_SCOPE_CLOUDFRONT else self.region
        return self._rows("WafWebAcl", region=region)

    def list_web_acls(self, Scope: str, **_kwargs: Any) -> dict[str, Any]:
        return {"WebACLs": self._web_acl_rows(Scope)}

    def get_web_acl(self, Scope: str, Id: str, **_kwargs: Any) -> dict[str, Any]:
        for row in self._web_acl_rows(Scope):
            if row.get("Id") == Id:
                return {"WebACL": row}
        raise KeyError(Id)

    def list_resources_for_web_acl(self, WebACLArn: str, ResourceType: str, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "wafv2":
            raise AttributeError("list_resources_for_web_acl")
        for row in self._rows("WafWebAclResources"):
            if row.get("WebACLArn") == WebACLArn and row.get("ResourceType") == ResourceType:
                return {"ResourceArns": row.get("ResourceArns") or []}
        return {"ResourceArns": []}

    def describe_subscription(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "shield":
            raise AttributeError("describe_subscription")
        rows = self._rows("ShieldSubscription", region=GLOBAL_SAMPLE_REGION)
        return {"Subscription": rows[0]} if rows else {}

    def list_protections(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "shield":
            raise AttributeError("list_protections")
        return {"Protections": self._rows("ShieldProtection", region=GLOBAL_SAMPLE_REGION)}

    def describe_direct_connect_gateways(self, **_kwargs: Any) -> dict[str, Any]:
        if self.service != "directconnect":
            raise AttributeError("describe_direct_connect_gateways")
        return {"directConnectGateways": self._rows("DirectConnectGateway", region=GLOBAL_SAMPLE_REGION)}

    def describe_direct_connect_gateway_associations(
        self, directConnectGatewayId: str, **_kwargs: Any
    ) -> dict[str, Any]:
        if self.service != "directconnect":
            raise AttributeError("describe_direct_connect_gateway_associations")
        rows = [
            row
            for row in self._rows("DirectConnectGatewayAssociation", region=GLOBAL_SAMPLE_REGION)
            if row.get("directConnectGatewayId") == directConnectGatewayId
        ]
        return {"directConnectGatewayAssociations": rows}

    def __getattr__(self, name: str):
        spec = _LIST_CALLS.get((self.service, name))
        if spec is None:
            raise AttributeError(name)
        resource_type, result_key = spec

        def call(**_kwargs: Any) -> dict[str, Any]:
            return {result_key: self._rows(resource_type)}

        return call


class SampleAccountSession(AccountSession):
    """``AccountSession`` whose clients read the local sample files."""

    def __init__(
        self,
        account_id: str,
        account_name: str,
        items: dict[tuple[str, str], list[dict[str, Any]]],
    ) -> None:
        # No boto session: feed-local does not call AWS.
        self.boto_session = None
        self.account_id = account_id
        self.account_name = account_name
        self._items = items

    def client(self, service: str, region: str) -> SampleClient:
        return SampleClient(service, region, self._items)


def load_sample_session(account_id: str, directory: Path | None = None) -> SampleAccountSession:
    """Build a session from one account's sample files.

    The account display name comes from the ``Account`` sample (the IAM alias
    captured at dump time). When that file is absent the account id is used.
    ``ACCOUNT_ALIASES`` still applies inside ``collect()``, as it does on a scan.
    """
    directory = directory if directory is not None else samples_dir()
    prefix = _account_prefix(account_id)
    paths = sorted(directory.glob(f"{prefix}*.json")) if directory.is_dir() else []
    if not paths:
        raise SystemExit(
            f"No sample files for account {account_id} under {directory}. "
            "Run python -m collector --dump for that account first."
        )
    account_name = account_id
    items: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for path in paths:
        resource_type = resource_type_from_filename(account_id, path.name)
        if resource_type is None:
            logger.warning("Skipping unrecognized sample file %s", path.name)
            continue
        body = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(body, dict):
            logger.warning("Skipping sample file %s; body is not an object", path.name)
            continue
        if resource_type == "Account":
            name = body.get("name")
            if isinstance(name, str) and name:
                account_name = name
            continue
        region = body.get("region")
        if not isinstance(region, str):
            logger.warning("Skipping sample file %s; region is missing", path.name)
            continue
        items.setdefault((region, resource_type), []).append(body)
    return SampleAccountSession(account_id, account_name, items)


def require_sample_files(account_ids: list[str], directory: Path | None = None) -> None:
    """Abort before any database write when an account has no sample files."""
    directory = directory if directory is not None else samples_dir()
    missing = [account_id for account_id in account_ids if not has_sample_files(account_id, directory)]
    if missing:
        listed = ", ".join(missing)
        raise SystemExit(
            f"No sample files for {listed} under {directory}. "
            "Run python -m collector --dump for each account first."
        )


def has_sample_files(account_id: str, directory: Path) -> bool:
    return directory.is_dir() and any(directory.glob(f"{_account_prefix(account_id)}*.json"))


def dump_account(session: AccountSession, regions: list[str], directory: Path | None = None) -> None:
    """One describe pass for one account, written as sample files. No Memgraph."""
    from .fetch import collect

    sink = SampleSink(session.account_id, directory)
    sink.directory.mkdir(parents=True, exist_ok=True)
    sink.record("Account", session.account_id, "global", {"name": session.account_name})
    collect(session, regions, sink)
    removed = sink.discard_stale()
    logger.info(
        "Wrote %d sample file(s) for account %s under %s (%d stale file(s) removed)",
        sink.written,
        session.account_id,
        sink.directory,
        removed,
    )


class SampleSessions:
    """Session source for a feed: every account that has sample files."""

    mode = "feed"

    def __init__(self, account_ids: list[str], directory: Path) -> None:
        self._ids = account_ids
        self.directory = directory

    def account_ids(self) -> list[str]:
        return list(self._ids)

    def session_for(self, account_id: str) -> SampleAccountSession:
        from .sessions import NO_SAMPLES, SessionError

        if not has_sample_files(account_id, self.directory):
            raise SessionError(
                account_id,
                NO_SAMPLES,
                f"no sample files for account {account_id}; dump it first",
            )
        return load_sample_session(account_id, self.directory)
