"""Direct Connect: the fake scenarios, what a scan builds from them, and what it
does when a call is refused, fails, or answers with something new."""
from __future__ import annotations

import importlib.util
from collections import defaultdict
from pathlib import Path
from typing import Any

import botocore.session
import pytest
from botocore.model import ListShape, Shape, StructureShape

from collector.aws import permissions
from collector.aws.fetch import collect
from collector.aws.response_filter import PARSED_MEMBERS
from collector.aws.run import RunReport
from collector.aws.sample_fields import KEEP, safe_item
from collector.aws.samples import SampleAccountSession
from common.config import get_settings
from common.topology import Topology

from denied import FailingSession, client_error

REGIONS = ["eu-central-1", "eu-west-1", "us-east-1"]
HUB_EU, HUB_US, SOLO = "999990000001", "999990000002", "999990000301"
ACTIONS = {op: action for op, action in permissions.ACTIONS.items() if action.startswith("directconnect:")}
METHODS = {
    "describe_connections": "DescribeConnections",
    "describe_lags": "DescribeLags",
    "describe_virtual_interfaces": "DescribeVirtualInterfaces",
    "describe_direct_connect_gateways": "DescribeDirectConnectGateways",
    "describe_direct_connect_gateway_associations": "DescribeDirectConnectGatewayAssociations",
}
# Sample type -> the response structure it is an item of.
SHAPES = {
    "DirectConnectConnection": "Connection",
    "DirectConnectLag": "Lag",
    "DirectConnectVif": "VirtualInterface",
    "DirectConnectGateway": "DirectConnectGateway",
    "DirectConnectGatewayAssociation": "DirectConnectGatewayAssociation",
}


def _load_generator():
    path = Path(__file__).resolve().parents[1] / "scripts/gen_fake_samples.py"
    spec = importlib.util.spec_from_file_location("gen_fake_samples", path)
    module = importlib.util.module_from_spec(spec)
    import sys

    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def fake():
    module = _load_generator()
    builder = module.Builder("example", 42)
    builder.build()
    assert module.check(builder) == []
    return builder


def _session(fake, account_id: str) -> SampleAccountSession:
    """The account's items as a dump would hold them."""
    items: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    account = next(a for a in fake.accounts if a.id == account_id)
    for resource_type, _id, region, item in account.items:
        if resource_type != "Account":
            items[(region, resource_type)].append({**safe_item(resource_type, item), "region": region})
    return SampleAccountSession(account_id, account.name, items)


@pytest.fixture(scope="module")
def graphs(fake) -> dict[str, Topology]:
    return {a: collect(_session(fake, a), REGIONS) for a in (HUB_EU, HUB_US, SOLO)}


def _nodes(topo: Topology, label: str) -> dict[str, Any]:
    """By name, because the ids are random."""
    return {n.properties.get("name"): n for n in topo.nodes if n.label == label}


def _links(topo: Topology, rel: str, source: str) -> list[Any]:
    return [e for e in topo.edges if e.type == rel and e.from_id == source]


def _one(topo: Topology, label: str, name: str) -> Any:
    return _nodes(topo, label)[name]


# -- the fake data ------------------------------------------------------------
def _check(value: Any, shape: Shape, path: str) -> list[str]:
    if isinstance(shape, StructureShape):
        errors = [f"{path}.{key} is not a field" for key in value if key not in shape.members]
        return errors + [e for k, v in value.items() if k in shape.members for e in _check(v, shape.members[k], f"{path}.{k}")]
    if isinstance(shape, ListShape):
        return [e for item in value for e in _check(item, shape.member, path)] if isinstance(value, list) else [path]
    kinds = {"string": str, "integer": int, "long": int, "boolean": bool}
    if type(value) is not kinds[shape.type_name]:
        return [f"{path} is a {type(value).__name__}, not a {shape.type_name}"]
    allowed = getattr(shape, "enum", None)
    return [f"{path}={value} is not one of {allowed}"] if allowed and value not in allowed else []


def test_the_fake_items_match_the_model_of_the_service(fake) -> None:
    model = botocore.session.get_session().get_service_model("directconnect")
    seen, errors = set(), []
    for account in fake.accounts:
        for resource_type, item_id, _region, item in account.items:
            if resource_type in SHAPES:
                seen.add(resource_type)
                errors += _check(item, model.shape_for(SHAPES[resource_type]), item_id)
    assert seen == set(SHAPES)
    assert errors == []


def test_the_model_check_finds_a_wrong_field_type_and_enum() -> None:
    model = botocore.session.get_session().get_service_model("directconnect")
    wrong = {"vlan": "1", "name": "x", "virtualInterfaceState": "new"}
    assert len(_check(wrong, model.shape_for("VirtualInterface"), "vif")) == 3


def test_the_keep_lists_hold_the_fields_the_client_parses() -> None:
    parsed = PARSED_MEMBERS["directconnect"]
    for resource_type, shape in SHAPES.items():
        assert set(KEEP[resource_type]) == parsed[shape], resource_type
    assert set(KEEP["DirectConnectLag"]["connections"][0]) == parsed["Connection"]
    assert set(KEEP["DirectConnectVif"]["bgpPeers"][0]) == parsed["BGPPeer"]
    association = KEEP["DirectConnectGatewayAssociation"]
    assert set(association["associatedGateway"]) == parsed["AssociatedGateway"]
    assert set(association["associatedCoreNetwork"]) == parsed["AssociatedCoreNetwork"]


# -- one test per way to connect ------------------------------------------------
def test_1_a_private_interface_reaches_a_vpn_gateway(graphs) -> None:
    topo = graphs[SOLO]
    circuit = _one(topo, "DirectConnect", "dc-zurich-dx")
    vif = _one(topo, "DirectConnectVif", "solo-private")
    assert [e.to_id for e in _links(topo, "HAS_VIF", circuit.id)] == [vif.id]
    (link,) = _links(topo, "CONNECTS", vif.id)
    assert link.to_label == "VpnGateway"
    assert _links(topo, "ATTACHES", link.to_id)


def test_2_a_gateway_reaches_vpn_gateways_of_two_accounts(graphs) -> None:
    topo = graphs[HUB_EU]
    gateway = _one(topo, "DirectConnectGateway", "vpcs-dxgw")
    links = _links(topo, "ASSOCIATES_WITH", gateway.id)
    assert {e.to_label for e in links} == {"VpnGateway"}
    assert all(e.properties["state"] == "associated" and e.properties["allowedPrefixes"] for e in links)
    far = [n for n in topo.nodes if n.label == "VpnGateway" and n.owning_account == HUB_US]
    # A preview for the account that has not been scanned yet.
    assert far and {n.properties["region"] for n in far} == {"us-east-1"}
    assert {n.id for n in far} < {e.to_id for e in links}


def test_3_a_gateway_reaches_the_owners_copy_of_each_transit_gateway(graphs) -> None:
    topo = graphs[HUB_EU]
    gateway = _one(topo, "DirectConnectGateway", "corp-dxgw")
    targets = {e.to_id for e in _links(topo, "ASSOCIATES_WITH", gateway.id)}
    assert len(targets) == 3
    assert {t.split("::")[0] for t in targets} == {HUB_EU, HUB_US}
    assert targets <= {n.id for n in topo.nodes if n.label == "TransitGateway"}
    assert "region" not in gateway.properties


def test_4_a_public_interface_reaches_nothing_and_keeps_its_prefixes(graphs) -> None:
    topo = graphs[HUB_US]
    vif = _one(topo, "DirectConnectVif", "public-services")
    assert _links(topo, "CONNECTS", vif.id) == []
    assert vif.properties["type"] == "public" and vif.properties["advertisedPrefixes"] == ["2001:db8:100::/48"]
    over = _one(topo, "DirectConnectVif", "public-vpn").properties["advertisedPrefixes"][0].removesuffix("/32")
    assert over in {n.properties.get("ipAddress") for n in topo.nodes if n.label == "CustomerGateway"}


def test_5_a_hosted_interface_belongs_to_its_real_owner_in_both_scans(graphs) -> None:
    for account in (HUB_EU, SOLO):
        vif = _one(graphs[account], "DirectConnectVif", "solo-hosted")
        assert vif.owning_account == SOLO and vif.properties["accountId"] == SOLO
        edges = [e for e in graphs[account].edges if vif.id in (e.from_id, e.to_id)]
        assert {e.type for e in edges} == {"HAS_VIF", "CONNECTS"}
        assert {e.owning_account for e in edges} == {SOLO}


def test_6_a_lag_is_one_object_with_its_circuits(graphs) -> None:
    circuits = _nodes(graphs[HUB_EU], "DirectConnect")
    lag = circuits["dc-frankfurt-lag"]
    assert not {"dc-frankfurt-dx-1", "dc-frankfurt-dx-2"} & set(circuits)
    assert lag.properties["kind"] == "lag" and lag.properties["circuitCount"] == 2
    assert [c.split("|")[1:4] for c in lag.properties["circuits"]] == [
        ["dc-frankfurt-dx-1", "available", "10Gbps"], ["dc-frankfurt-dx-2", "available", "10Gbps"],
    ]
    assert lag.properties["awsDevice"].startswith("EqFR5-") and lag.properties["tags"]["Owner"] == "Platform"
    assert len(_links(graphs[HUB_EU], "HAS_VIF", lag.id)) == 2


def test_7_a_private_ip_vpn_names_the_attachment_it_runs_over(graphs) -> None:
    topo = graphs[HUB_EU]
    vpns = [n.properties for n in topo.nodes if n.label == "VpnConnection" and "transportAttachmentId" in n.properties]
    assert len(vpns) == 1 and vpns[0]["outsideIpAddressType"] == "PrivateIpv4"
    transport = next(n for n in topo.nodes if n.id == vpns[0]["transportAttachmentId"])
    assert transport.properties["type"] == "direct-connect-gateway"
    assert transport.properties["resourceId"] == _one(topo, "DirectConnectGateway", "corp-dxgw").id


def test_8_a_cloud_wan_network_is_kept_on_the_gateway(graphs) -> None:
    gateway = _one(graphs[HUB_EU], "DirectConnectGateway", "wan-dxgw")
    (network,) = gateway.properties["coreNetworks"]
    assert network.startswith("core-network-") and network.endswith(f"|{HUB_EU}")
    assert _links(graphs[HUB_EU], "ASSOCIATES_WITH", gateway.id) == []


def test_9_unused_and_unfinished_objects_keep_their_state(graphs) -> None:
    topo = graphs[HUB_US]
    spare = _one(topo, "DirectConnectGateway", "spare-dxgw")
    assert not [e for e in topo.edges if spare.id in (e.from_id, e.to_id)]
    states = {n.properties["name"]: n.properties["state"] for n in topo.nodes if n.label == "DirectConnect"}
    assert states["office-newyork-dx"] == "down" and states["party-core-dx"] == "requested"


# -- refused, failed, and unexpected answers ------------------------------------
def test_an_own_gateway_that_was_readable_once_loses_its_details(fake) -> None:
    topo = collect(FailingSession(_session(fake, HUB_EU), _denied()), REGIONS)
    (gateway,) = [n for n in topo.nodes if n.label == "DirectConnectGateway"]
    assert {k for k, v in gateway.properties.items() if v is not None} == {"directConnectGatewayId"}
    # Every property a readable gateway can have, or a new one would be left behind.
    full = collect(_session(fake, HUB_EU), REGIONS)
    assert set(gateway.properties) == {k for n in full.nodes if n.label == "DirectConnectGateway" for k in n.properties} | {"accountAlias"}
    report = RunReport("aws", "server", "scan")
    report.note_denied(HUB_EU, topo)
    assert report.gateways_named == {gateway.id} and report.gateways_read == set()


def _denied(*methods: str) -> dict[str, Exception]:
    return {m: client_error(METHODS[m], "AccessDeniedException") for m in methods or METHODS}


def _dx_labels(topo: Topology) -> set[str]:
    return {n.label for n in topo.nodes if n.label.startswith("DirectConnect")}


def test_a_role_without_the_permissions_still_gives_a_complete_scan(fake) -> None:
    topo = collect(FailingSession(_session(fake, SOLO), _denied()), REGIONS)
    assert (topo.missing_actions, topo.kept_sections, topo.incomplete) == ([], [], [])
    # The associations are only asked for a gateway that was read.
    assert set(topo.optional_actions) == set(ACTIONS.values()) - {"directconnect:DescribeDirectConnectGatewayAssociations"}
    assert _dx_labels(topo) == set()
    assert any(n.label == "Vpc" for n in topo.nodes)


@pytest.mark.parametrize(("value", "collected"), [(None, True), ("true", True), ("false", False)])
def test_the_setting_leaves_direct_connect_out_as_a_whole(fake, monkeypatch, value: str | None, collected: bool) -> None:
    monkeypatch.delenv("COLLECT_DIRECT_CONNECT", raising=False)
    if value:
        monkeypatch.setenv("COLLECT_DIRECT_CONNECT", value)
    get_settings.cache_clear()
    try:
        # Off makes no call, so a role that refuses them reports nothing.
        denied = collect(FailingSession(_session(fake, HUB_EU), _denied()), REGIONS)
        topo = collect(_session(fake, HUB_EU), REGIONS)
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    assert bool(_dx_labels(topo)) is collected
    assert bool(denied.optional_actions) is collected
    # An attachment names a gateway, and that alone must not bring one back.
    assert bool(_dx_labels(denied)) is collected
    assert topo.incomplete == [] and any(n.label == "TransitGateway" for n in topo.nodes)


def test_an_attachment_proves_a_gateway_that_could_not_be_read(fake) -> None:
    topo = collect(FailingSession(_session(fake, HUB_US), _denied()), REGIONS)
    (gateway,) = [n for n in topo.nodes if n.label == "DirectConnectGateway"]
    assert gateway.properties == {"directConnectGatewayId": gateway.id}
    (link,) = _links(topo, "ASSOCIATES_WITH", gateway.id)
    assert link.to_label == "TransitGateway" and link.to_id.startswith(HUB_US)


@pytest.mark.parametrize("method", METHODS)
def test_one_refused_call_skips_only_its_part(fake, method: str) -> None:
    full = collect(_session(fake, HUB_EU), REGIONS)
    topo = collect(FailingSession(_session(fake, HUB_EU), _denied(method)), REGIONS)
    assert topo.optional_actions == [ACTIONS[METHODS[method]]]
    assert (topo.missing_actions, topo.kept_sections, topo.incomplete) == ([], [], [])
    assert _dx_labels(topo) >= _dx_labels(full) - {"DirectConnectVif"}


@pytest.mark.parametrize("method", METHODS)
def test_any_other_failure_leaves_the_scan_incomplete(fake, method: str) -> None:
    topo = collect(FailingSession(_session(fake, HUB_EU), {method: TimeoutError()}), REGIONS)
    assert topo.incomplete and topo.optional_actions == []
    assert any(n.label == "Vpc" for n in topo.nodes)


def test_the_alert_is_one_for_all_accounts(fake) -> None:
    def alerts(*scans: Topology) -> list[dict[str, Any]]:
        report = RunReport("aws", "server", "scan")
        for number, topo in enumerate(scans):
            report.note_denied(str(number), topo)
        return report.to_dict()["alerts"]

    refused = {a: collect(FailingSession(_session(fake, a), _denied()), REGIONS) for a in (HUB_EU, HUB_US, SOLO)}
    (info,) = alerts(refused[SOLO], refused[SOLO])
    assert (info["kind"], info["level"]) == ("dedicated-connections-not-allowed", "info")
    assert info["actions"] == sorted(refused[SOLO].optional_actions)
    (warning,) = alerts(refused[SOLO], refused[HUB_US])
    assert (warning["kind"], warning["level"]) == ("dedicated-gateway-unread", "warning")
    # The gateway's own account could read it, so nothing is unknown.
    (settled,) = alerts(refused[HUB_US], collect(_session(fake, HUB_EU), REGIONS))
    assert settled["level"] == "info"
    assert alerts(collect(_session(fake, HUB_EU), REGIONS)) == []


def _collect(items: dict[str, list[dict[str, Any]]]) -> Topology:
    rows = {("global" if t.startswith("DirectConnectGateway") else REGIONS[0], t): v for t, v in items.items()}
    topo = collect(SampleAccountSession(SOLO, SOLO, rows), [REGIONS[0]])
    assert topo.incomplete == []
    return topo


def test_an_unknown_state_or_a_missing_field_costs_only_that_field() -> None:
    topo = _collect({
        "DirectConnectConnection": [{}, {"connectionId": "dxcon-1", "connectionState": "brand-new", "tags": None}],
        "DirectConnectLag": [{}, {"lagId": "dxlag-1", "connections": [{}]}],
        "DirectConnectVif": [{}, {"virtualInterfaceId": "dxvif-1", "virtualInterfaceType": "new", "bgpPeers": [{}],
                                  "routeFilterPrefixes": [{}]}],
        "DirectConnectGateway": [{}, {"directConnectGatewayId": "gw-1"}],
        "DirectConnectGatewayAssociation": [
            {"directConnectGatewayId": "gw-1"},
            {"directConnectGatewayId": "gw-1", "associatedGateway": {"id": "vgw-1", "type": "new"}},
            {"directConnectGatewayId": "gw-1", "associatedGateway": {"id": "other-1", "type": "new"}},
            {"directConnectGatewayId": "gw-1", "associatedGateway": {"type": "transitGateway"}},
        ],
    })
    assert {n.id for n in topo.nodes if n.label.startswith("DirectConnect")} == {"dxcon-1", "dxlag-1", "dxvif-1", "gw-1"}
    assert next(n for n in topo.nodes if n.id == "dxcon-1").properties["state"] == "brand-new"
    assert [e.to_id for e in topo.edges if e.type == "ASSOCIATES_WITH"] == ["vgw-1"]


def test_what_aws_lists_after_it_is_gone_is_left_out() -> None:
    topo = _collect({
        "DirectConnectConnection": [{"connectionId": "dxcon-1", "connectionState": "deleted"}],
        "DirectConnectLag": [{"lagId": "dxlag-1", "lagState": "deleted"}],
        "DirectConnectVif": [{"virtualInterfaceId": "dxvif-1", "virtualInterfaceState": "deleted"}],
        "DirectConnectGateway": [
            {"directConnectGatewayId": "gw-1", "directConnectGatewayState": "deleted"}, {"directConnectGatewayId": "gw-2"},
        ],
        "DirectConnectGatewayAssociation": [
            {"directConnectGatewayId": "gw-2", "associationState": "disassociated", "associatedGateway": {"id": "vgw-1"}},
        ],
    })
    assert [n.id for n in topo.nodes if n.label.startswith("DirectConnect")] == ["gw-2"]
    assert not [e for e in topo.edges if e.type == "ASSOCIATES_WITH"]


def test_a_secret_in_a_name_or_tag_is_dropped() -> None:
    secret = "password=placeholder"
    circuit = {"connectionId": "dxcon-1", "connectionName": secret}
    topo = _collect({"DirectConnectLag": [{
        "lagId": "dxlag-1", "lagName": secret, "connections": [circuit],
        "tags": [{"key": "bgp-password", "value": "placeholder"}, {"key": "Owner", "value": secret}],
    }]})
    (lag,) = [n for n in topo.nodes if n.label == "DirectConnect"]
    assert secret not in repr(lag) and "tags" not in lag.properties
    assert lag.properties["circuits"] == ["dxcon-1||||"]


def test_every_page_is_read() -> None:
    from collector.aws.fetch import _dx_pages

    class Client:
        def describe_lags(self, nextToken: str | None = None):
            return {None: {"lags": [1], "nextToken": "a"}, "a": {"lags": [2], "nextToken": "b"}, "b": {"lags": [3]}}[nextToken]

    assert _dx_pages(Client(), "describe_lags", "lags") == [1, 2, 3]
