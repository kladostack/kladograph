"""API serving the topology graph to the frontend.

The topology is read-only. The only writes are user settings (account filters,
IP pools).

Endpoints:
    GET /health          - liveness probe
    GET /graph           - the full graph as {nodes, edges}
    GET /expand/{id}     - a node plus its immediate neighbors (lazy expand)
    GET /stream          - SSE stream that emits an event whenever the graph changes
    /filters             - user-defined account filters, read (see api/filters.py)
    /ipam/pools          - user-defined IP address pools, read (see api/ipam.py)
    /aws/...             - reads for one VPC at a time (see api/aws.py)
    GET /collector/status - accounts and owners the last cycle could not collect, and alerts
    /settings/...        - settings writes and the access probe
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sse_starlette.sse import EventSourceResponse

from api.aws import router as aws_router
from api.collector import router as collector_router
from api.collector import settings_router as collector_settings_router
from api.filters import router as filters_router
from api.filters import settings_router
from api.ipam import router as ipam_router
from api.ipam import settings_router as ipam_settings_router
from api.params import Provider
from common import account_filters, collector_status, ipam_pools, memgraph
from common.account_filters import LABEL as FILTER_LABEL
from common.collector_status import LABEL as STATUS_LABEL
from common.ipam_pools import LABEL as POOL_LABEL
from common.ipam_reservations import LABEL as RESERVATION_LABEL
from common.config import get_settings
from common.schema import NODE_ID_KEYS, ON_DEMAND_COUNTS, ON_DEMAND_LABELS

logger = logging.getLogger(__name__)

settings = get_settings()


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    # The Bolt pool is opened on the first query. Close it when the process
    # stops so connections are released instead of dropped.
    yield
    memgraph.close_driver()


app = FastAPI(title="Network Topology API", version="0.8.1", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(filters_router)
app.include_router(settings_router)
app.include_router(ipam_router)
app.include_router(ipam_settings_router)
app.include_router(collector_router)
app.include_router(aws_router)
app.include_router(collector_settings_router)

# WHERE fragment matching a node by any of its possible id properties.
_ID_MATCH = " OR ".join(f"n.{key} = $id" for key in set(NODE_ID_KEYS.values()))

# Rows collected before `provider` was stamped have no value. They still belong
# to the only provider stored today, so a missing value matches the filter.
def _provider_clause(alias: str) -> str:
    return f"({alias}.provider IS NULL OR {alias}.provider = $provider)"


def _served_clause(alias: str) -> str:
    """Leaves out the labels a provider's own endpoint serves."""
    return " AND ".join(f"NOT {alias}:{label}" for label in sorted(ON_DEMAND_LABELS))


def _on_demand_counts(provider: str) -> dict[tuple[str, str], dict[str, int]]:
    """(label, node id) -> the counts that stand in for the nodes left out."""
    counts: dict[tuple[str, str], dict[str, int]] = {}
    for (label, rel_type), prop in ON_DEMAND_COUNTS.items():
        for row in memgraph.run_read(
            f"MATCH (n:{label})-[r:{rel_type}]->() WHERE {_provider_clause('n')} "
            f"RETURN n.{NODE_ID_KEYS[label]} AS id, count(r) AS c",
            provider=provider,
        ):
            counts.setdefault((label, row["id"]), {})[prop] = row["c"]
    return counts


def _primary_label(labels: list[str]) -> str | None:
    for label in labels:
        if label in NODE_ID_KEYS:
            return label
    return None


def _clean_props(props: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in props.items() if not k.startswith("_")}


def _node_id(labels: list[str], props: dict[str, Any]) -> str | None:
    label = _primary_label(labels)
    if label is None:
        return None
    return props.get(NODE_ID_KEYS[label])


def _to_node(labels: list[str], props: dict[str, Any]) -> dict[str, Any] | None:
    label = _primary_label(labels)
    node_id = _node_id(labels, props)
    if label is None or node_id is None:
        return None
    return {"id": node_id, "label": label, "properties": _clean_props(props)}


def _to_edge(
    rel_type: str,
    rel_props: dict[str, Any],
    a_labels: list[str],
    a_props: dict[str, Any],
    b_labels: list[str],
    b_props: dict[str, Any],
) -> dict[str, Any] | None:
    source = _node_id(a_labels, a_props)
    target = _node_id(b_labels, b_props)
    if source is None or target is None:
        return None
    return {
        "id": f"{source}|{rel_type}|{target}",
        "type": rel_type,
        "source": source,
        "target": target,
        "properties": _clean_props(rel_props),
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/graph")
def get_graph(provider: Provider = "aws") -> dict[str, list]:
    node_rows = memgraph.run_read(
        f"MATCH (n) WHERE NOT n:_Meta AND NOT n:{FILTER_LABEL} AND NOT n:{POOL_LABEL} AND NOT n:{RESERVATION_LABEL} AND NOT n:{STATUS_LABEL} AND "
        f"{_served_clause('n')} AND {_provider_clause('n')} "
        "RETURN labels(n) AS labels, properties(n) AS props",
        provider=provider,
    )
    edge_rows = memgraph.run_read(
        "MATCH (a)-[r]->(b) WHERE NOT a:_Meta AND NOT b:_Meta AND "
        f"{_served_clause('a')} AND {_served_clause('b')} AND {_provider_clause('a')} AND {_provider_clause('b')} AND {_provider_clause('r')} "
        "RETURN type(r) AS type, properties(r) AS props, "
        "labels(a) AS alabels, properties(a) AS aprops, "
        "labels(b) AS blabels, properties(b) AS bprops",
        provider=provider,
    )

    nodes = [n for row in node_rows if (n := _to_node(row["labels"], row["props"]))]
    counts = _on_demand_counts(provider)
    for node in nodes:
        node["properties"].update(counts.get((node["label"], node["id"]), {}))
    edges = [
        e
        for row in edge_rows
        if (
            e := _to_edge(
                row["type"], row["props"], row["alabels"], row["aprops"], row["blabels"], row["bprops"]
            )
        )
    ]
    return {"nodes": nodes, "edges": edges}


@app.get("/expand/{node_id}")
def expand(node_id: str, provider: Provider = "aws") -> dict[str, list]:
    rows = memgraph.run_read(
        f"MATCH (n) WHERE ({_ID_MATCH}) AND {_served_clause('n')} AND {_provider_clause('n')} "
        f"MATCH (n)-[r]-(m) WHERE NOT m:_Meta AND NOT m:{FILTER_LABEL} AND NOT m:{POOL_LABEL} AND NOT m:{RESERVATION_LABEL} AND NOT m:{STATUS_LABEL} AND {_served_clause('m')} AND {_provider_clause('m')} AND {_provider_clause('r')} "
        "RETURN labels(n) AS nlabels, properties(n) AS nprops, "
        "type(r) AS type, properties(r) AS rprops, startNode(r) = n AS outgoing, "
        "labels(m) AS mlabels, properties(m) AS mprops",
        id=node_id,
        provider=provider,
    )
    if not rows:
        # Node exists but has no neighbors, or does not exist at all.
        exists = memgraph.run_read(
            f"MATCH (n) WHERE ({_ID_MATCH}) AND {_served_clause('n')} AND {_provider_clause('n')} RETURN count(n) AS c",
            id=node_id,
            provider=provider,
        )
        if not exists or exists[0]["c"] == 0:
            raise HTTPException(status_code=404, detail=f"Node {node_id} not found")
        return {"nodes": [], "edges": []}

    nodes: dict[str, dict] = {}
    edges: dict[str, dict] = {}
    for row in rows:
        center = _to_node(row["nlabels"], row["nprops"])
        neighbor = _to_node(row["mlabels"], row["mprops"])
        if center:
            nodes[center["id"]] = center
        if neighbor:
            nodes[neighbor["id"]] = neighbor
        if center and neighbor:
            if row["outgoing"]:
                a_labels, a_props, b_labels, b_props = (
                    row["nlabels"], row["nprops"], row["mlabels"], row["mprops"],
                )
            else:
                a_labels, a_props, b_labels, b_props = (
                    row["mlabels"], row["mprops"], row["nlabels"], row["nprops"],
                )
            edge = _to_edge(row["type"], row["rprops"], a_labels, a_props, b_labels, b_props)
            if edge:
                edges[edge["id"]] = edge

    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


def _current_version() -> int:
    rows = memgraph.run_read("MATCH (m:_Meta {id: 'topology'}) RETURN m.updatedAt AS updatedAt")
    if rows and rows[0].get("updatedAt") is not None:
        return int(rows[0]["updatedAt"])
    return 0


DATABASE_DOWN = "database-down"


def _versions() -> tuple[int, int, int, int]:
    return (
        _current_version(),
        account_filters.current_version(),
        ipam_pools.current_version(),
        collector_status.current_version(),
    )


@app.get("/stream")
async def stream():
    """Emit 'update' when the collector rewrites the graph, 'filters' when the
    custom account filters change, 'ipam' when the IP pools change, and
    'collector' when the collector status changes."""

    async def event_generator():
        last = -1
        last_filters = -1
        last_ipam = -1
        last_collector: int | str = -1
        while True:
            try:
                version, filters, pools, status = await asyncio.to_thread(_versions)
            except Exception as exc:  # noqa: BLE001 - keep the stream open while the database is down
                # A changed `collector` version makes the map read the
                # status, which then carries the database alert.
                if last_collector != DATABASE_DOWN:
                    logger.warning("Stream cannot read the database: %s", type(exc).__name__)
                    last_collector = DATABASE_DOWN
                    yield {"event": "collector", "data": DATABASE_DOWN}
                await asyncio.sleep(3)
                continue
            if version != last:
                last = version
                yield {"event": "update", "data": str(version)}
            if filters != last_filters:
                last_filters = filters
                yield {"event": "filters", "data": str(filters)}
            if pools != last_ipam:
                last_ipam = pools
                yield {"event": "ipam", "data": str(pools)}
            if status != last_collector:
                last_collector = status
                yield {"event": "collector", "data": str(status)}
            await asyncio.sleep(3)

    return EventSourceResponse(event_generator())
