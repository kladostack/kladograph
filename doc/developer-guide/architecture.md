# Code architecture

A browser map of cloud network topology. You can expand it. The collector
reads one cloud at a time and writes a graph. The map draws that graph.

The map requests one provider at a time, with `GET /graph?provider=`. A new
cloud is a new collector plus a view profile. The view profile holds the
icons, which object is the backbone, and how containers nest. The JSON the
API returns stays the same shape. Nodes carry a `provider` property.

The collector only reads the cloud. It never creates, updates, or deletes
cloud resources.

## The four parts

```
cloud credentials
    -> collector (Python)
        -> Memgraph (graph database, Bolt port 7687)
            -> API (FastAPI, port 8000)
                -> frontend (Vite, port 5173)
                    -> browser
```

| Part | Code | Job |
|---|---|---|
| Collector | `backend/collector/` | List network resources and write them into Memgraph. |
| Shared backend | `backend/common/` | Settings, the graph schema, and the Memgraph driver. Both the collector and the API use this. |
| API | `backend/api/` | Read the graph and return JSON. It does not call a cloud. |
| Frontend | `frontend/` | Draw the graph. It does not talk to Memgraph or a cloud. |

Memgraph is not in this repo. Run it locally and point `MEMGRAPH_URI` at it.
The app speaks Bolt, the same protocol as Neo4j, and Cypher.

## What crosses each boundary

The collector and the API share the database. They do not call each other.
The frontend and the API share JSON. The frontend does not know Cypher.

1. **Collector to Memgraph.** The collector builds an in-memory `Topology`
   of nodes and edges, then upserts it with `MERGE`. Running a scan again
   updates the same nodes. It does not insert duplicates.
2. **API to frontend.** `GET /graph` returns
   `{ nodes, edges }`. Each node is `{ id, label, properties }`. Each edge is
   `{ id, type, source, target, properties }`. Properties whose names start
   with `_` are internal and are removed before the response is sent.
3. **Live refresh.** The collector stamps a hidden `_Meta` node when a scan
   finishes. `GET /stream` is a server-sent event stream. The frontend
   reloads `/graph` when that event fires.

`GET /health` is a liveness check. `GET /expand/{id}` returns one node and
its immediate neighbors. The main map loads the full graph from `/graph`.

## Identity, in one paragraph

Two accounts can see the same cloud resource under one provider id. The
graph keeps one node per account view. The node's id looks like
`<account id>::<provider id>`. The provider id is still stored as a normal
property, for display and for matching copies of the same resource.
[Graph schema](schema.md) explains the rule. Each provider's pairs are
linked from that page. [Collector](collector.md) explains when the extra
copies are written. The UI uses this id.

## What you see in the browser

The left menu picks one cloud provider and one view. The map never
mixes providers on one canvas.

- **Dynamic map**, the default. A Cytoscape graph. With nothing selected,
  the backbone objects are drawn as a chipset board. Selecting one opens
  its attached networks.
- **Account tree**. An account wheel, and the centred account's regions,
  VPCs and subnets as a tree, with a search that narrows to matching
  accounts. No Cytoscape.
- **IPAM**. Used and free address space, by pool.

A provider is selectable only when `frontend/src/providers/index.ts` marks
it available. A listed cloud with no collector and no view profile stays
disabled.

## AWS

The resources collected today are VPCs, subnets, transit gateways, gateways,
peerings, and routes. AWS is the only provider marked available.

In the dynamic view, transit gateways are the chipset board. Selecting one
opens its attached VPCs, route tables, and gateways. The explorer is
account, then region, then VPC, then subnet.

Describe calls live in `backend/collector/aws/fetch.py`. Labels live in
`backend/collector/aws/schema.py`. The relationship table is
[schema/aws.md](schema/aws.md).
