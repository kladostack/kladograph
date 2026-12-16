"""The shared id-key registry is the merge of the provider schema modules."""
from __future__ import annotations

import collector.aws.fetch as aws_fetch
import collector.aws.schema as aws
import collector.graph_writer as graph_writer
from collector.graph_writer import NODE_ID_KEYS as writer_keys
from common.memgraph import NODE_ID_KEYS as memgraph_keys
from common.schema import NODE_ID_KEYS
from common.topology import Topology

# Id keys that moved off the raw AWS id. A merge that drops them silently
# writes the wrong uniqueness constraint.
_ACCOUNT_SCOPED = {
    "Vpc": "nodeId",
    "Subnet": "nodeId",
    "NatGateway": "nodeId",
    "TransitGateway": "nodeId",
    "TgwRouteTable": "nodeId",
}


def test_registry_is_the_merge_of_provider_maps() -> None:
    merged = {**aws.NODE_ID_KEYS}
    assert NODE_ID_KEYS == merged
    assert NODE_ID_KEYS == aws.NODE_ID_KEYS


def test_provider_labels_do_not_overlap() -> None:
    seen: set[str] = set()
    for provider_map in (aws.NODE_ID_KEYS,):
        overlap = seen & provider_map.keys()
        assert overlap == set()
        seen.update(provider_map)


def test_account_scoped_labels_use_node_id() -> None:
    for label, id_key in _ACCOUNT_SCOPED.items():
        assert aws.NODE_ID_KEYS[label] == id_key
        assert NODE_ID_KEYS[label] == id_key


def test_protection_labels_are_registered() -> None:
    assert NODE_ID_KEYS["WafWebAcl"] == "webAclArn"
    assert NODE_ID_KEYS["ShieldProtection"] == "protectionId"


def test_relationship_type_strings_stay_semantic() -> None:
    rels = {name: value for name, value in vars(aws).items() if name.startswith("REL_")}
    assert rels
    for name, value in rels.items():
        assert isinstance(value, str) and value
        assert name.removeprefix("REL_") == value


def test_aws_collector_uses_the_aws_schema_module() -> None:
    assert aws_fetch.schema is aws
    assert graph_writer.Topology is Topology
    assert aws_fetch.Topology is Topology


def test_writer_and_bootstrap_use_the_registry() -> None:
    assert writer_keys is NODE_ID_KEYS
    assert memgraph_keys is NODE_ID_KEYS
