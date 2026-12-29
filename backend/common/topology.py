"""Provider-neutral graph accumulated by one collection run.

Collectors add nodes and edges here. The writer reads them back. Nothing in
this module names a cloud.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Iterable, Iterator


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
    # The parts of the scan that wrote this row (Topology.section).
    sections: list[str] = field(default_factory=list)


@dataclass
class Edge:
    type: str
    from_label: str
    from_id: str
    to_label: str
    to_id: str
    properties: dict[str, Any] = field(default_factory=dict)
    owning_account: str | None = None
    sections: list[str] = field(default_factory=list)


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
        # Permissions the scan lacks, and the sections that miss rows because
        # of them. The writer prunes every other section.
        self.missing_actions: list[str] = []
        self.kept_sections: list[str] = []
        # Permissions an optional part lacks. Nothing is kept for them.
        self.optional_actions: list[str] = []
        self._section: str | None = None

    @contextmanager
    def section(self, name: str) -> Iterator[None]:
        """Stamp every row added inside with ``name``."""
        outer, self._section = self._section, name
        try:
            yield
        finally:
            self._section = outer

    def mark_denied(self, action: str, sections: Iterable[str] = ()) -> None:
        """A call was refused. Keep the old rows of ``sections``, or of the
        current section when none is given."""
        if action not in self.missing_actions:
            self.missing_actions.append(action)
        names = list(sections) or ([self._section] if self._section else [])
        if not names:
            # Nothing says which rows are missing, so none can be deleted.
            self.mark_incomplete(action)
        self.kept_sections.extend(s for s in names if s not in self.kept_sections)

    def mark_optional_denied(self, action: str) -> None:
        """A call of a part the role may leave out was refused. The scan is
        complete without it, and the part's old rows are pruned."""
        if action not in self.optional_actions:
            self.optional_actions.append(action)

    def _stamp(self, sections: list[str]) -> None:
        if self._section and self._section not in sections:
            sections.append(self._section)

    def mark_incomplete(self, part: str) -> None:
        if part not in self.incomplete:
            self.incomplete.append(part)

    def add_node(
        self,
        label: str,
        node_id: str,
        *,
        owning_account: str | None = None,
        cleared: Iterable[str] = (),
        **properties: Any,
    ) -> None:
        """``cleared`` names stored properties to remove. The writer merges, so one
        that is only left out keeps its old value."""
        if not node_id:
            return
        key = (label, node_id)
        clean = {**dict.fromkeys(cleared), **{k: v for k, v in properties.items() if v is not None}}
        if key in self._nodes:
            node = self._nodes[key]
            node.properties.update(clean)
            if owning_account is not None:
                node.owning_account = owning_account
        else:
            node = self._nodes[key] = Node(
                label=label, id=node_id, properties=clean, owning_account=owning_account
            )
        self._stamp(node.sections)

    def add_edge(
        self,
        rel_type: str,
        from_label: str,
        from_id: str,
        to_label: str,
        to_id: str,
        *,
        owning_account: str | None = None,
        cleared: Iterable[str] = (),
        **properties: Any,
    ) -> None:
        if not from_id or not to_id:
            return
        clean = {**dict.fromkeys(cleared), **{k: v for k, v in properties.items() if v is not None}}
        key = (rel_type, from_label, from_id, to_label, to_id, tuple(sorted(clean.items())))
        previous = self._edges.get(key)
        edge = self._edges[key] = Edge(
            type=rel_type,
            from_label=from_label,
            from_id=from_id,
            to_label=to_label,
            to_id=to_id,
            properties=clean,
            owning_account=owning_account,
            sections=previous.sections if previous else [],
        )
        self._stamp(edge.sections)

    @property
    def nodes(self) -> list[Node]:
        return list(self._nodes.values())

    @property
    def edges(self) -> list[Edge]:
        return list(self._edges.values())
