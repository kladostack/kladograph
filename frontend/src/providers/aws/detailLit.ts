// The account view's lit path for one object, read from a Cytoscape graph
// and the scene the layout wrote. Shared by the account view and the
// ingress map, which lay out with the same code and so light the same way.

import type { Core, NodeSingular } from "cytoscape";
import { ROUTE_LIT_CLASS, subnetFlowId } from "./accountBoard";
import type { BoardScene } from "./boardScene";
import { DETAIL_INGRESS_CLASS } from "./detailIngress";
import { DX_LINK } from "./directConnect";
import { detailLitWalk, type DxWalkLink, type DetailLink, type DetailLit, type DetailNode } from "./litEngine";
import { DetailViewRouteLitRule, detailLitState, detailTierOf, type DetailTierId, type LitEvent } from "./litRules";

export interface DetailLitGraph {
  nodes: DetailNode[];
  links: DetailLink[];
  // Direct Connect, walked one way at a time (litEngine `dxWalk`).
  dxLinks: DxWalkLink[];
}

// The walk's graph: the relations the layout routes, the route lits it drew
// (internet paths, the ingress column), and a subnet's share of its VPC's
// route-table traffic. Built once per layout.
export function buildDetailLitGraph(cy: Core, scene: BoardScene): DetailLitGraph {
  const shown = cy.nodes(":visible");
  // An ingress column object's tier is its kind's.
  const nodes: DetailNode[] = shown.map((n) => ({
    id: n.id(),
    tier: n.hasClass(DETAIL_INGRESS_CLASS)
      ? ((n.data("ingressTier") as DetailTierId | undefined) ?? null)
      : n.data("peerVpc")
        ? "PeerVpc"
        : detailTierOf(String(n.data("nodeLabel") ?? ""), String(n.data("tgwMode") ?? "")),
  }));
  const links: DetailLink[] = cy
    .edges(`.board-link[linkKind != "${DX_LINK}"], .chip-link, .HAS_ROUTE_TABLE, .EGRESS_TO, .INGRESS_TO, .VPC_PEERS_WITH, .ROUTES_TO`)
    .map((e) => ({ a: e.source().id(), b: e.target().id() }));
  for (const i of scene.nodes(`.${ROUTE_LIT_CLASS}`)) {
    links.push({ a: String(i.data("a")), b: String(i.data("b")) });
  }
  shown.filter(".Subnet").forEach((sub) => {
    const vpc = sub.ancestors(".Vpc").first();
    // The same egress rule as the subnet's traffic (detailFlowsOf).
    const ownEgress = sub.connectedEdges(".EGRESS_TO").nonempty();
    const known = vpc.descendants(".Subnet").connectedEdges(".EGRESS_TO").nonempty();
    vpc.connectedEdges(".EGRESS_TO").forEach((e) => {
      if (!(known && !ownEgress)) links.push({ a: sub.id(), b: e.target().id() });
    });
    vpc.connectedEdges(".INGRESS_TO").forEach((e) => {
      links.push({ a: e.source().id(), b: sub.id() });
    });
  });
  const here = new Set(nodes.map((n) => n.id));
  const dxLinks: DxWalkLink[] = cy
    .edges(`.board-link[linkKind = "${DX_LINK}"]`)
    .map((e) => ({ source: e.source().id(), target: e.target().id(), carries: e.data("carries") as string[] }))
    .filter((l) => here.has(l.source) && here.has(l.target));
  return { nodes, links, dxLinks };
}

// One object's lit path (litRules `DetailViewRouteLitRule`).
export function detailLitOf(scene: BoardScene, g: DetailLitGraph, node: NodeSingular, event: LitEvent): DetailLit {
  const open = node.data("collapsed") !== true;
  const expandable = node.hasClass("TransitGateway") && scene.nodes(".acct-expand").some((i) => i.data("tgwId") === node.id());
  const peer = node.data("peerVpc") === true;
  const rule = DetailViewRouteLitRule[detailLitState(String(node.data("nodeLabel") ?? ""), expandable, open, peer)][event];
  // No rule: the object alone, no route lits.
  const lit: DetailLit = rule
    ? detailLitWalk(node.id(), rule, g.nodes, g.links, node.hasClass("Vpc") && open ? node.descendants(".Subnet:visible").map((n) => n.id()) : [], undefined, g.dxLinks)
    : { ids: new Set([node.id()]), pairs: new Set<string>(), peers: new Set<string>() };
  // An object inside an open VPC lights that VPC (its slot) too: containment
  // is not a link, so the walk never reaches it. No route lit for it.
  if (!node.hasClass("Vpc")) {
    const own = node.ancestors(".Vpc").first();
    const vpcId = own.nonempty() ? own.id() : (node.data("igwVpc") as string | undefined);
    if (vpcId) lit.ids.add(vpcId);
  }
  return lit;
}

// The traffic a click lights: a VPC's own egress and ingress with its route
// tables, or a subnet's share of its VPC's (no VPC hop). A subnet sends to
// the transit gateway only when its own routes do; with no subnet-level data
// in the VPC at all, the VPC's stands in.
export function detailFlowsOf(node: NodeSingular): Set<string> {
  const out = new Set<string>();
  if (node.hasClass("Vpc")) {
    node.connectedEdges(".EGRESS_TO, .INGRESS_TO").forEach((e) => {
      if (e.connectedNodes(".TgwRouteTable").nonempty()) out.add(e.id());
    });
  } else if (node.hasClass("Subnet")) {
    const vpc = node.ancestors(".Vpc").first();
    const ownEgress = node.connectedEdges(".EGRESS_TO").nonempty();
    const known = vpc.descendants(".Subnet").connectedEdges(".EGRESS_TO").nonempty();
    vpc.connectedEdges(".EGRESS_TO, .INGRESS_TO").forEach((e) => {
      if (e.hasClass("EGRESS_TO") && known && !ownEgress) return;
      out.add(subnetFlowId(e.id(), node.id()));
    });
  }
  return out;
}
