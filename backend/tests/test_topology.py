"""Deduping rules for the shared in-memory graph."""
from __future__ import annotations

from common.topology import Topology


def test_provider_is_required() -> None:
    try:
        Topology("")
    except ValueError:
        return
    raise AssertionError("blank provider should be rejected")


def test_add_node_skips_blank_ids_and_merges_properties() -> None:
    topo = Topology("aws")
    topo.add_node("Vpc", "", cidr="10.0.0.0/16")
    topo.add_node("Vpc", "vpc-1", cidr="10.0.0.0/16", name=None)
    topo.add_node("Vpc", "vpc-1", name="app", owning_account="111")

    assert len(topo.nodes) == 1
    node = topo.nodes[0]
    assert node.id == "vpc-1"
    assert node.properties == {"cidr": "10.0.0.0/16", "name": "app"}
    assert node.owning_account == "111"


def test_add_node_does_not_clear_an_existing_owner() -> None:
    topo = Topology("aws")
    topo.add_node("Vpc", "vpc-1", owning_account="111")
    topo.add_node("Vpc", "vpc-1", cidr="10.0.0.0/16")
    assert topo.nodes[0].owning_account == "111"


def test_add_edge_skips_blank_ends_and_dedupes() -> None:
    topo = Topology("aws")
    topo.add_edge("HAS_SUBNET", "Vpc", "vpc-1", "Subnet", "")
    topo.add_edge("HAS_SUBNET", "Vpc", "vpc-1", "Subnet", "subnet-1", cidr="10.0.1.0/24")
    topo.add_edge("HAS_SUBNET", "Vpc", "vpc-1", "Subnet", "subnet-1", cidr="10.0.1.0/24")
    topo.add_edge("ROUTES_TO", "Subnet", "subnet-1", "Vpc", "vpc-2", cidr="10.1.0.0/16")

    assert len(topo.edges) == 2
    assert {edge.type for edge in topo.edges} == {"HAS_SUBNET", "ROUTES_TO"}


def test_mark_incomplete_keeps_each_part_once() -> None:
    topo = Topology("aws")
    assert topo.incomplete == []
    topo.mark_incomplete("region eu-central-1")
    topo.mark_incomplete("region eu-central-1")
    topo.mark_incomplete("shield")
    assert topo.incomplete == ["region eu-central-1", "shield"]


def test_rows_carry_every_section_that_wrote_them() -> None:
    topo = Topology("aws")
    topo.add_node("Account", "1")
    with topo.section("a"):
        topo.add_node("Vpc", "vpc-1")
        topo.add_edge("CONTAINS", "Account", "1", "Vpc", "vpc-1")
    with topo.section("b"):
        topo.add_node("Vpc", "vpc-1")
        topo.add_edge("CONTAINS", "Account", "1", "Vpc", "vpc-1")
    assert [n.sections for n in topo.nodes] == [[], ["a", "b"]]
    assert topo.edges[0].sections == ["a", "b"]


def test_a_denied_call_keeps_its_section_and_is_not_incomplete() -> None:
    topo = Topology("aws")
    with topo.section("a"):
        topo.mark_denied("svc:List")
    topo.mark_denied("svc:List", ["a", "b"])
    assert topo.missing_actions == ["svc:List"]
    assert topo.kept_sections == ["a", "b"]
    assert topo.incomplete == []


def test_a_denied_call_outside_a_section_deletes_nothing() -> None:
    topo = Topology("aws")
    topo.mark_denied("svc:List")
    assert topo.incomplete == ["svc:List"]


def _stub_writer(monkeypatch) -> list[str]:
    from collector import graph_writer

    calls: list[str] = []
    monkeypatch.setattr(graph_writer, "_write_nodes", lambda *a: calls.append("nodes"))
    monkeypatch.setattr(graph_writer, "_write_edges", lambda *a: calls.append("edges"))
    monkeypatch.setattr(graph_writer, "_prune", lambda *a: calls.append("prune"))
    monkeypatch.setattr(graph_writer, "_write_meta", lambda *a: calls.append("meta"))
    monkeypatch.setattr(graph_writer.ipam_reservations, "clear_conflicts", lambda *a: None)
    return calls


def test_write_prunes_a_complete_scan(monkeypatch) -> None:
    from collector import graph_writer

    calls = _stub_writer(monkeypatch)
    graph_writer.write(Topology("aws"), "111111111111")
    assert "prune" in calls


def test_write_keeps_rows_when_the_scan_was_incomplete(monkeypatch) -> None:
    from collector import graph_writer

    calls = _stub_writer(monkeypatch)
    topo = Topology("aws")
    topo.mark_incomplete("region eu-central-1")
    graph_writer.write(topo, "111111111111")
    assert calls == ["nodes", "edges", "meta"]
