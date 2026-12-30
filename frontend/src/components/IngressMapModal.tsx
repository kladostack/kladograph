import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import cytoscape, { type Core, type NodeSingular } from "cytoscape";
import { getAccountViewIcon } from "../providers/aws/icons";
import { getStylesheet, INGRESS_TILE } from "../style";
import { boardPalette, type RouteColors } from "../providers/aws/boardPalette";
import { BoardLayer, type BeltTile } from "../providers/aws/boardLayer";
import { BoardScene, pickTightest } from "../providers/aws/boardScene";
import { DETAIL_INGRESS_CLASS } from "../providers/aws/detailIngress";
import {
  MAP_OFF_CLASS,
  MAP_PEER_CLASS,
  ingressMapAccountGroups,
  ingressMapBounds,
  ingressMapGroupsFor,
  ingressMapResourceElements,
  layoutIngressMap,
  setMapOpenVpc,
  type IngressMapLayout,
} from "../providers/aws/ingressMap";
import { ingressMapLit, ingressMapStartOf, type IngressMapLit, type IngressMapTab } from "../providers/aws/ingressMapLit";
import { PARKED } from "../providers/aws/layout";
import { nodeLook } from "../providers/aws/nodeLook";
import { beltCopies, beltDuration, beltOrder, beltStep, easeInOutCubic } from "../providers/aws/vpcBelt";
import type { Theme } from "../theme";
import type { GraphNode } from "../types";
import { attachCanvasWheel } from "./canvasWheel";
import { attachPointerRest } from "./pointerRest";
import { attachCanvasScroll } from "./canvasScroll";
import { FitGlyph } from "./FitGlyph";
import { MoonGlyph, SunGlyph } from "./Toolbar";
import type { IngressMapTarget, Selection } from "./TopologyGraph";
import { useEscapeLayer } from "./useEscapeLayer";
import { Magnifier } from "./magnifier";
import MagnifierTile from "./MagnifierTile";

interface Props {
  target: IngressMapTarget;
  theme: Theme;
  routeColors: RouteColors;
  font: string;
  // A click on an object fills the detail window, as on the page.
  onSelect: (selection: Selection) => void;
  onClose: () => void;
}

interface Tip {
  x: number;
  y: number;
  name: string;
  type: string;
}

type MapTab = IngressMapTab;

// The map's own light / dark choice, kept per browser. Unset: the app's.
const THEME_KEY = "kladograph-imap-theme";
function savedMapTheme(fallback: Theme): Theme {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    // Storage can be blocked; the app's theme applies.
  }
  return fallback;
}
function saveMapTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Not saved this time; the switch still works for this visit.
  }
}

// Screen margin around the fitted map.
const MAP_PAD = 28;
// The fit never draws an object tile larger than this on screen.
const MAP_MAX_TILE_PX = 80;
// Zoom range: down to half the fit, up to this.
const MAP_MAX_ZOOM = 3;
// Ingress wrap widths tried, as multiples of the canvas width at the
// largest tile; the one the fit draws largest wins.
const FLOW_TRIES = [0.5, 0.7, 1, 1.4, 2, 3];
// Lit classes this map sets on its own nodes.
const HOVER_CLASSES = "hovered acct-path-hot";
const SELECT_CLASSES = "highlighted lit-self";
const coloured = (n: NodeSingular) => n.hasClass("acct-obj") || n.hasClass("acct-leaf");
// A container on show (open VPC, zone, region) is a frame: it lights nothing.
const isFrame = (n: NodeSingular) => n.isParent() && n.children(":visible").nonempty();
const stillMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// Host class while the VPCBelt turns: everything but the belt is dimmed.
const BELT_CLASS = "imap-belt";
// The fade `imap-belt` runs (index.css): the new VPC's objects come in once
// the map is faded.
const BELT_FADE_MS = 160;
const regionOf = (n: NodeSingular) => {
  const v = ((n.data("node") as GraphNode | null)?.properties ?? {})["region"];
  return typeof v === "string" ? v : "";
};

// IngressMapModal: opened by a click on an enabled ingress object of the
// account view. Tab 1, the VPC view, draws the ingress map (ingressMap.ts):
// the clicked kind's resources and their relatives in rows, the account
// view's VPC row with one VPC open in the middle, and that VPC's inside. A
// click on another VPC opens it instead. Tab 2, the Account view, draws
// every ingress object of the account over the VPC row, every VPC closed. It opens fitted; the wheel scrolls,
// Ctrl + wheel or a pinch zooms, the fit button fits again. Escape, the
// scrim, or the close button closes it.
export default function IngressMapModal({ target, theme, routeColors, font, onSelect, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<MapTab>("vpc");
  const [tip, setTip] = useState<Tip | null>(null);
  const [mapTheme, setMapTheme] = useState<Theme>(() => savedMapTheme(theme));
  const palette = useMemo(() => boardPalette(mapTheme, routeColors), [mapTheme, routeColors]);
  const stylesheet = useMemo(() => getStylesheet(palette, font), [palette, font]);
  const cyRef = useRef<Core | null>(null);
  const layerRef = useRef<BoardLayer | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEscapeLayer(true, onClose, { fromInputs: true });

  // The map: built once per target. Theme and font changes restyle it below.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const account = tab === "account";
    const surface = document.createElement("div");
    surface.className = "cy-surface";
    Object.assign(surface.style, { position: "absolute", inset: "0", zIndex: "1" });
    host.append(surface);
    const cy = cytoscape({
      container: surface,
      elements: target.elements,
      style: stylesheet as any,
      layout: { name: "preset" },
      autoungrabify: true,
      boxSelectionEnabled: false,
      // The wheel is canvasWheel's; a drag pans.
      userZoomingEnabled: false,
      userPanningEnabled: true,
    });
    cyRef.current = cy;
    // Every relation is carried by the wiring, never a direct line.
    cy.edges().style("display", "none");
    const scene = new BoardScene();
    const layer = new BoardLayer(host, cy, scene);
    layerRef.current = layer;
    layer.setPalette(palette);
    layer.setFont(font);
    // The map's extent, as a box (bounds are symmetric about the backbone).
    const scroll = attachCanvasScroll(host, cy, () => {
      const b = ingressMapBounds(cy, scene);
      return b ? { x1: -b.half, x2: b.half, y1: b.y1, y2: b.y2 } : null;
    });
    const detachWheel = attachCanvasWheel(host, cy, scroll.clamp);
    const detachRest = attachPointerRest(host);

    let openVpc = target.openVpc;
    // The VPCBelt: the row's order, the open VPC in the middle.
    let order = account ? [...target.vpcIds] : beltOrder(target.vpcIds, openVpc);
    let map: IngressMapLayout = { links: [], vpcOf: new Map(), collapsed: new Set(), belt: null };
    let hovered: NodeSingular[] = [];
    let rings: NodeSingular[] = [];
    let slotHover: string | null = null;
    let held: IngressMapLit | null = null;
    // The held click's object, and whether a hover has put its colours
    // aside for the moment (a selected VPC only: hover on anything but a
    // VPC lights by its own rules, and leaving it brings the VPC back).
    let heldNode: NodeSingular | null = null;
    let heldAside = false;

    const litOf = (node: NodeSingular) =>
      ingressMapLit(
        node.id(),
        ingressMapStartOf(String(node.data("nodeLabel") ?? ""), node.hasClass(DETAIL_INGRESS_CLASS), node.hasClass("peer-vpc")),
        map,
        tab,
      );
    const off = (n: NodeSingular) => n.hasClass(MAP_OFF_CLASS);
    const setRings = (ids: Iterable<string>) => {
      cy.batch(() => {
        for (const n of rings) if (!n.removed()) n.removeClass(MAP_PEER_CLASS);
        rings = [];
        for (const id of ids) {
          const n = cy.getElementById(id) as NodeSingular;
          if (n.empty()) continue;
          n.addClass(MAP_PEER_CLASS);
          rings.push(n);
        }
      });
    };
    // The held click's colours on or off (scene sets and node classes).
    const paintHeld = (on: boolean) => {
      if (!held || !heldNode) return;
      const lit = held;
      const self = heldNode;
      scene.setRouteFocus("select", on ? lit.pairs : null);
      scene.setObjectsLit("select", on ? lit.ids : null, on ? self.id() : null, new Set());
      cy.batch(() => {
        if (!on) {
          cy.nodes(".highlighted, .lit-self").removeClass(SELECT_CLASSES);
          return;
        }
        for (const id of lit.ids) {
          const n = cy.getElementById(id) as NodeSingular;
          if (n.nonempty() && coloured(n)) n.addClass("highlighted");
        }
        if (!self.removed()) self.addClass("lit-self");
      });
    };
    const clearHover = () => {
      slotHover = null;
      scene.setRouteFocus("hover", null);
      scene.setObjectsLit("hover", null);
      setRings(held?.rings ?? []);
      if (heldAside) {
        heldAside = false;
        paintHeld(true);
      }
      if (hovered.length === 0) return;
      const was = hovered;
      hovered = [];
      cy.batch(() => {
        for (const n of was) if (!n.removed()) n.removeClass(HOVER_CLASSES);
      });
    };
    const paintHover = (node: NodeSingular, fromSlot = false) => {
      clearHover();
      if (layer.belting()) return;
      if (!fromSlot && isFrame(node)) return;
      if (off(node)) return;
      if (fromSlot) slotHover = node.id();
      // A held click owns the colours: hover marks the object only. A
      // selected VPC steps aside for a hover on anything but a VPC.
      if (held) {
        const vpcHeld = !!heldNode && heldNode.hasClass("Vpc");
        if (!vpcHeld || node.hasClass("Vpc")) {
          if (coloured(node)) {
            node.addClass("hovered");
            hovered = [node];
          }
          return;
        }
        paintHeld(false);
        heldAside = true;
      }
      const lit = litOf(node);
      scene.setRouteFocus("hover", lit.pairs);
      scene.setObjectsLit("hover", lit.ids, node.id(), new Set());
      setRings(lit.rings);
      cy.batch(() => {
        for (const id of lit.ids) {
          const n = cy.getElementById(id) as NodeSingular;
          if (n.empty() || !coloured(n)) continue;
          n.addClass(id === node.id() ? "hovered" : "acct-path-hot");
          hovered.push(n);
        }
      });
    };
    const clearSelect = () => {
      if (held) onSelectRef.current(null);
      held = null;
      heldNode = null;
      heldAside = false;
      cy.batch(() => cy.nodes(".highlighted, .lit-self").removeClass(SELECT_CLASSES));
      setRings([]);
      scene.setRouteFocus("select", null);
      scene.setObjectsLit("select", null);
      cy.$(":selected").unselect();
    };
    const select = (node: NodeSingular) => {
      clearHover();
      clearSelect();
      const lit = litOf(node);
      scene.setRouteFocus("select", lit.pairs);
      scene.setObjectsLit("select", lit.ids, node.id(), new Set());
      setRings(lit.rings);
      cy.batch(() => {
        for (const id of lit.ids) {
          const n = cy.getElementById(id) as NodeSingular;
          if (n.nonempty() && coloured(n)) n.addClass("highlighted");
        }
        node.addClass("lit-self");
      });
      held = lit;
      heldNode = node;
      const backing = node.data("node") as GraphNode | undefined;
      if (!backing) return;
      // Another account's VPC: the detail window starts with its account.
      const accountId = String(node.data("accountId") ?? "");
      onSelectRef.current(
        node.hasClass("peer-vpc")
          ? { kind: "node", data: backing, account: { id: accountId, name: String(node.data("accountName") ?? accountId) } }
          : { kind: "node", data: backing },
      );
    };

    // Fits the whole map, centred on the backbone, objects no larger than
    // MAP_MAX_TILE_PX. Returns the zoom (0: nothing to fit).
    const fitZoom = () => {
      const b = ingressMapBounds(cy, scene);
      if (!b) return 0;
      const w = Math.max(1, cy.width() - 2 * MAP_PAD);
      const h = Math.max(1, cy.height() - 2 * MAP_PAD);
      return Math.min(w / (2 * b.half), h / (b.y2 - b.y1), MAP_MAX_TILE_PX / INGRESS_TILE);
    };
    const fit = () => {
      layer.finishBelt();
      const b = ingressMapBounds(cy, scene);
      const zoom = fitZoom();
      if (!b || zoom <= 0) return;
      cy.minZoom(zoom / 2);
      cy.maxZoom(Math.max(MAP_MAX_ZOOM, zoom));
      cy.zoom(zoom);
      cy.pan({ x: cy.width() / 2, y: cy.height() / 2 - ((b.y1 + b.y2) / 2) * zoom });
      clearHover();
      setTip(null);
    };
    fitRef.current = fit;

    // Lays out with the ingress wrap width the fit draws largest.
    const relayout = () => {
      const unit = cy.width() / (MAP_MAX_TILE_PX / INGRESS_TILE);
      let best = FLOW_TRIES[0];
      let bestZoom = -1;
      for (const f of FLOW_TRIES) {
        layoutIngressMap(cy, scene, order, f * unit, tab, target.peerVpcIds);
        const z = fitZoom();
        if (z > bestZoom + 1e-6) {
          bestZoom = z;
          best = f;
        }
      }
      map = layoutIngressMap(cy, scene, order, best * unit, tab, target.peerVpcIds);
      layer.request();
      scroll.invalidate();
    };
    // Opens one VPC: its resources replace the last ones. The first open
    // fits; a switch keeps the view, so the VPC tier never moves.
    const openOne = (vpcId: string, fitAfter: boolean) => {
      clearHover();
      clearSelect();
      openVpc = vpcId;
      const vpc = cy.getElementById(vpcId) as NodeSingular;
      const groups = vpc.nonempty() ? ingressMapGroupsFor(target, vpcId, regionOf(vpc)) : [];
      cy.batch(() => {
        cy.nodes(`.${DETAIL_INGRESS_CLASS}`).remove();
        setMapOpenVpc(cy, vpcId);
        cy.add(ingressMapResourceElements(groups, target.ingressNodes));
      });
      relayout();
      if (fitAfter) fit();
    };
    if (account) {
      // Every VPC closed, none muted (nothing opens here), every ingress
      // object of the account.
      cy.batch(() => {
        setMapOpenVpc(cy, "");
        cy.nodes(`.${MAP_OFF_CLASS}`).removeClass(MAP_OFF_CLASS);
        cy.add(ingressMapResourceElements(ingressMapAccountGroups(target.rows, target.accountId), target.ingressNodes));
      });
      relayout();
      fit();
    } else {
      openOne(openVpc, true);
    }

    // Another VPC: the belt turns right until it is in the middle. The map
    // fades first (`imap-belt`), and only once it is faded do the new VPC's
    // subnets and ingress objects replace the old ones, while the belt is
    // still turning. The row's places never move, so the belt can start on
    // the current layout.
    const switchTo = (vpcId: string) => {
      layer.finishBelt();
      clearHover();
      clearSelect();
      setTip(null);
      const k = beltStep(order, vpcId);
      const was = cy.getElementById(vpcId) as NodeSingular;
      const wasBox = was.boundingBox({ includeLabels: false });
      const plainLook = nodeLook(was);
      // The chosen VPC is lit from the click on: its tile turns in the
      // selected colours, and the detail window shows it at once.
      was.addClass(SELECT_CLASSES);
      const wasTile = { look: nodeLook(was), w: wasBox.w, h: wasBox.h, y: was.position("y") };
      was.removeClass(SELECT_CLASSES);
      const backing = was.data("node") as GraphNode | undefined;
      if (backing) onSelectRef.current({ kind: "node", data: backing });
      const closing = openVpc;
      order = beltOrder(order, vpcId);
      const done = () => select(cy.getElementById(vpcId) as NodeSingular);
      const oldBelt = map.belt;
      if (k === 0 || !oldBelt || stillMotion()) {
        openOne(vpcId, false);
        done();
        return;
      }

      // The belt's tiles for the row as it stands, and the real row parked
      // under them. Built again after the swap from the new layout.
      const tiles: BeltTile[] = [];
      let parked: { n: NodeSingular; at: { x: number; y: number } }[] = [];
      const fill = (belt: NonNullable<typeof map.belt>, ids: readonly string[], swapped: boolean) => {
        tiles.length = 0;
        parked = [];
        ids.forEach((id, j) => {
          const n = cy.getElementById(id) as NodeSingular;
          if (n.empty()) return;
          const xs = (e: number) => beltCopies(belt.centres, j, k, e);
          if (id === vpcId) {
            tiles.push({ ...wasTile, xs });
            return;
          }
          if (!swapped && id === closing) {
            // Still open until the swap: drawn as the tile it becomes.
            const look = { ...plainLook, label: String(n.data("displayLabel") ?? "") };
            tiles.push({ look, w: wasTile.w, h: wasTile.h, y: wasTile.y, xs });
            return;
          }
          const b = n.boundingBox({ includeLabels: false });
          tiles.push({ look: nodeLook(n), w: b.w, h: b.h, y: n.position("y"), xs });
          parked.push({ n, at: { ...n.position() } });
        });
        cy.batch(() => {
          for (const p of parked) p.n.position(PARKED);
        });
      };
      const onRow = new Set(oldBelt.ids);
      fill(oldBelt, order.filter((id) => onRow.has(id)), false);

      let swapped = false;
      const swap = () => {
        if (swapped) return;
        swapped = true;
        window.clearTimeout(swapTimer);
        openOne(vpcId, false);
        const belt = map.belt ?? oldBelt;
        fill(belt, belt.ids, true);
        layer.request();
      };
      const swapTimer = window.setTimeout(swap, BELT_FADE_MS);

      host.classList.add(BELT_CLASS);
      const mid = order.filter((id) => onRow.has(id)).indexOf(vpcId);
      const target = mid >= 0 ? { x: oldBelt.centres[mid], y: wasTile.y, w: wasTile.w, h: wasTile.h } : null;
      layer.playBelt(tiles, oldBelt.box, target, beltDuration(k), easeInOutCubic, () => {
        // Ended early (another click, a fit): the swap still comes first.
        swap();
        cy.batch(() => {
          for (const p of parked) if (!p.n.removed()) p.n.position(p.at);
        });
        host.classList.remove(BELT_CLASS);
        done();
      });
    };

    const slotAt = (x: number, y: number) => {
      const slot = pickTightest(scene.nodes(".vpc-slot"), x, y);
      const vpc = slot ? cy.getElementById(String(slot.data("vpcId") ?? "")) : null;
      return vpc && vpc.nonempty() ? (vpc as NodeSingular) : null;
    };
    const showTip = (n: NodeSingular, at: { x: number; y: number }) =>
      setTip({ x: at.x, y: at.y, name: String(n.data("fullLabel") ?? n.data("displayLabel") ?? n.id()), type: String(n.data("nodeLabel") ?? "") });

    cy.on("mouseover", "node", (evt) => {
      const n = evt.target as NodeSingular;
      if (isFrame(n) || layer.belting()) return;
      showTip(n, evt.renderedPosition);
      paintHover(n);
    });
    cy.on("mouseout", "node", (evt) => {
      if (isFrame(evt.target as NodeSingular)) return;
      setTip(null);
      clearHover();
    });
    // The open VPC is hovered and clicked through its slot in the VPC row.
    cy.on("mousemove", (evt) => {
      if (layer.belting()) return;
      const on = evt.target as NodeSingular | Core;
      if (on !== cy && !isFrame(on as NodeSingular)) return;
      const vpc = slotAt(evt.position.x, evt.position.y);
      if (vpc) {
        if (slotHover !== vpc.id()) {
          paintHover(vpc, true);
          showTip(vpc, evt.renderedPosition);
        }
      } else if (slotHover !== null) {
        clearHover();
        setTip(null);
      }
    });
    cy.on("tap", (evt) => {
      // A click while the belt turns lands on the finished row.
      if (layer.belting()) return;
      const on = evt.target as NodeSingular | Core;
      if (on === cy || isFrame(on as NodeSingular)) {
        const vpc = slotAt(evt.position.x, evt.position.y);
        if (vpc) select(vpc);
        else clearSelect();
        return;
      }
      const node = on as NodeSingular;
      if (off(node)) return;
      // Another VPC of the row: the belt brings it to the middle, open.
      // A peer VPC is fixed: a click selects it.
      if (!account && node.hasClass("Vpc") && !node.hasClass("peer-vpc") && node.id() !== openVpc) {
        switchTo(node.id());
        return;
      }
      select(node);
    });
    // Leaving the canvas from an object sends no mouseout: end the hover
    // here, so a held VPC comes back.
    const onLeave = () => {
      clearHover();
      setTip(null);
    };
    host.addEventListener("mouseleave", onLeave);
    cy.on("pan zoom", () => {
      clearHover();
      setTip(null);
    });

    // The layout follows the body's size; one pass per frame, only on a
    // real change.
    let last = { w: host.clientWidth, h: host.clientHeight };
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const now = { w: host.clientWidth, h: host.clientHeight };
        if (now.w === last.w && now.h === last.h) return;
        last = now;
        layer.finishBelt();
        cy.resize();
        layer.resize();
        clearHover();
        clearSelect();
        relayout();
        fit();
      });
    });
    observer.observe(host);

    return () => {
      host.classList.remove(BELT_CLASS);
      host.removeEventListener("mouseleave", onLeave);
      detachWheel();
      detachRest();
      scroll.detach();
      observer.disconnect();
      cancelAnimationFrame(frame);
      layer.destroy();
      cy.destroy();
      surface.remove();
      cyRef.current = null;
      layerRef.current = null;
      fitRef.current = () => {};
      setTip(null);
    };
    // Built once per target and tab; palette and font are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, tab]);

  // The magnifier (magnifier.ts): rebuilt with the map; its Escape layer is
  // newer than the modal's, so Escape turns it off before closing the map.
  const [lensOn, setLensOn] = useState(false);
  useEffect(() => {
    const cy = cyRef.current;
    const host = hostRef.current;
    if (!lensOn || !cy || !host) return;
    const lens = new Magnifier(host, cy, () => layerRef.current);
    return () => lens.destroy();
  }, [lensOn, target, tab]);
  useEscapeLayer(lensOn, () => setLensOn(false));

  useEffect(() => {
    cyRef.current?.style(stylesheet as any);
    layerRef.current?.setPalette(palette);
    layerRef.current?.setFont(font);
  }, [stylesheet, palette, font]);

  const icon = getAccountViewIcon(target.label);
  return createPortal(
    <>
      <div className="detail-scrim" onMouseDown={onClose} aria-hidden="true" />
      <section className="imap" data-theme={mapTheme} role="dialog" aria-modal="true" aria-label={`Ingress map: ${target.title}`}>
        <header className="imap-head">
          <span className="imap-glyph" aria-hidden="true">
            {icon && <img src={icon} alt="" />}
          </span>
          <h2 className="imap-title">Ingress map: {target.title}</h2>
          <div className="imap-tabs" role="tablist" aria-label="Map view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "vpc"}
              className={`imap-tab${tab === "vpc" ? " is-active" : ""}`}
              onClick={() => setTab("vpc")}
            >
              VPC view
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "account"}
              className={`imap-tab${tab === "account" ? " is-active" : ""}`}
              onClick={() => setTab("account")}
            >
              Account view
            </button>
          </div>
          <button
            type="button"
            className="imap-theme"
            aria-label="Dark mode"
            aria-pressed={mapTheme === "dark"}
            title={mapTheme === "dark" ? "Light mode (this map)" : "Dark mode (this map)"}
            onClick={() => {
              const next = mapTheme === "dark" ? "light" : "dark";
              setMapTheme(next);
              saveMapTheme(next);
            }}
          >
            {mapTheme === "dark" ? <SunGlyph /> : <MoonGlyph />}
          </button>
          <button type="button" className="imap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div ref={hostRef} className="graph-container is-ready imap-canvas">
          {tip && (
            <div className="ingress-map-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>
              <strong>{tip.name}</strong>
              <span>{tip.type}</span>
            </div>
          )}
          <div className="canvas-prompts">
            <MagnifierTile on={lensOn} onToggle={() => setLensOn((on) => !on)} />
            <button type="button" className="fit-prompt imap-fit" aria-label="Fit to window" title="Fit to window" onClick={() => fitRef.current()}>
              <span className="fit-prompt-icon">
                <FitGlyph />
              </span>
            </button>
          </div>
        </div>
      </section>
    </>,
    document.body,
  );
}
