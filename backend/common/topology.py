"""Provider-neutral graph accumulated by one collection run.

Collectors add nodes and edges here. The writer reads them back. Nothing in
this module names a cloud.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class Node:
    label: str
    id: str
    properties: dict[str, Any] = field(default_factory=dict)
    # Account responsible for this node's lifecycle (pruning). None means "the
    # account being scanned" and is resolved by the writer. Preview nodes created
    # for another account carry that account here so it, not the scanning
    # account, owns them.
    owning_account: str | None = None


@dataclass
class Edge:
    type: str
    from_label: str
    from_id: str
    to_label: str
    to_id: str
    properties: dict[str, Any] = field(default_factory=dict)
    owning_account: str | None = None


class Topology:
    """Accumulates deduplicated nodes and edges for one collection run."""

    def __init__(self, provider: str) -> None:
        if not provider:
            raise ValueError("provider is required")
        self.provider = provider
        self._nodes: dict[tuple[str, str], Node] = {}
        self._edges: dict[tuple, Edge] = {}
        # Parts of the scan that failed. The writer does not prune an
        # incomplete topology: a failed call must not delete what it missed.
        self.incomplete: list[str] = []

    def mark_incomplete(self, part: str) -> None:
        if part not in self.incomplete:
            self.incomplete.append(part)

    def add_node(
        self, label: str, node_id: str, *, owning_account: str | None = None, **properties: Any
    ) -> None:
        if not node_id:
            return
        key = (label, node_id)
        clean = {k: v for k, v in properties.items() if v is not None}
        if key in self._nodes:
            node = self._nodes[key]
            node.properties.update(clean)
            if owning_account is not None:
                node.owning_account = owning_account
        else:
            self._nodes[key] = Node(
                label=label, id=node_id, properties=clean, owning_account=owning_account
            )

    def add_edge(
        self,
        rel_type: str,
        from_label: str,
        from_id: str,
        to_label: str,
        to_id: str,
        *,
        owning_account: str | None = None,
        **properties: Any,
    ) -> None:
        if not from_id or not to_id:
            return
        clean = {k: v for k, v in properties.items() if v is not None}
        key = (rel_type, from_label, from_id, to_label, to_id, tuple(sorted(clean.items())))
        self._edges[key] = Edge(
            type=rel_type,
            from_label=from_label,
            from_id=from_id,
            to_label=to_label,
            to_id=to_id,
            properties=clean,
            owning_account=owning_account,
        )

    @property
    def nodes(self) -> list[Node]:
        return list(self._nodes.values())

    @property
    def edges(self) -> list[Edge]:
        return list(self._edges.values())
