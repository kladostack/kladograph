import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ElementDefinition } from "cytoscape";

import { deleteFilter, deleteIpamPool, fetchFilters, fetchGraph, fetchIpamPools,
  fetchIpamReservations,
  saveIpamReservation,
  deleteIpamReservation, fetchCollectorStatus, ApiUnreachableError, saveFilter, saveIpamPool, subscribeToUpdates,
  fetchSettingsAccess, putCollectorSchedule, requestCollection } from "./api";
import {
  allowedAccounts,
  baselineOnSave,
  categoryInUse,
  loadSelection,
  newUntagged,
  withBaseline,
  pruneSelection,
  sameSelection,
  saveSelection,
  type FilterSelection,
} from "./filters";
import { buildAccountList, buildAccountSearchList, hasResources, splitElements, toElements } from "./providers/aws/graphModel";
import { applyFont, DEFAULT_FONT as DEFAULT_FONT_ID, fontStack, initialFont, loadFont, type FontId } from "./font";
import { applyTheme, initialTheme, type Theme } from "./theme";
import { applyDetailAlpha, initialDetailAlpha, initialManualOpen, saveManualOpen } from "./detailWindow";
import type { CollectorStatus, FilterCategory, Graph } from "./types";
import { DEFAULT_PROVIDER, PROVIDERS, type ProviderId } from "./providers";
import { closeSettings, isSettingsRoute, openSettings, useHashRoute } from "./router";
import { DEFAULT_TOPOLOGY_MODE, topologyModesFor, type TopologyMode } from "./topology";
import { emptyPhase, PHASE_LIMIT_MS, type EmptyPhase } from "./emptyMap";
import EmptyMap from "./components/EmptyMap";
import ShortcutsModal from "./components/ShortcutsModal";
import { isTyping, keyAction, shortcutGroups } from "./shortcuts";
import { AWS_SHORTCUTS } from "./providers/aws/shortcuts";
import Toolbar, { type SyncLabel } from "./components/Toolbar";
import CollectControl from "./components/CollectControl";
import type { Schedule } from "./collectControl";
import DocsModal from "./components/DocsModal";
import NoticesModal from "./components/NoticesModal";
import TagAccountsModal from "./components/TagAccountsModal";
import { collectorProblems, cycleProgress } from "./collectorStatus";
import {
  NO_APP_ISSUES,
  buildNotices,
  countByLevel,
  firstOpenLevel,
  isAcked,
  loadAcks,
  pruneAcks,
  stampNotices,
  saveAcks,
  UNTAGGED_NOTICE,
  type AppIssues,
  type NoticeLevel,
} from "./notices";
import { useTabAttention } from "./components/tabAttention";
import InfoPanel from "./components/InfoPanel";
import MapManual from "./components/MapManual";
import IngressMapModal from "./components/IngressMapModal";
import NetworkAclWindow from "./components/NetworkAclWindow";
import SecurityGroupsWindow from "./components/SecurityGroupsWindow";
import { buildNetworkAcls } from "./providers/aws/networkAcl";
import { buildSecurityScopes } from "./providers/aws/securityGroups";
import type { SecurityKind } from "./providers/aws/securityObjects";
import { awsMapManual } from "./providers/aws/mapManual";
import { boardPalette, type RouteColorKey, type RouteColors } from "./providers/aws/boardPalette";
import { initialRouteColors, saveRouteColors } from "./providers/aws/routeColors";
import { applyIpamColors, initialIpamColors, saveIpamColors, type IpamColorKey, type IpamColors } from "./ipam/ipamColors";
import SideMenu from "./components/SideMenu";
import SettingsDialog from "./components/SettingsDialog";
import TgwSearch from "./components/TgwSearch";
import TopologyGraph, { type IngressMapTarget, type Selection, type TopologyGraphHandle } from "./components/TopologyGraph";
import ExplorerView, { type ExplorerViewHandle } from "./components/ExplorerView";
import type { PoolDef, ReservationDef } from "./providers/aws/ipamModel";

const STREAM_GRACE_MS = 20_000;
const STATUS_POLL_MS = 5 * 60_000;
const STATUS_POLL_URGENT_MS = 30_000;

// A failed graph load tries again on its own: there is no Refresh button.
const GRAPH_RETRY_MS = 30_000;

// The toolbar's green status label, or null when nothing is going on. A
// running collection wins over the map's own sync.
function syncLabel(status: CollectorStatus | null, loading: boolean): SyncLabel | null {
  const cycle = status?.cycle;
  if (cycle) {
    const n = cycle.accounts;
    const progress = cycleProgress(status);
    const text = n > 0 ? `Collecting ${cycle.done ?? 0}/${n}` : "Collecting";
    if (progress) return { text, reason: `Collecting accounts, ${progress} done` };
    return { text, reason: n > 0 ? `Collecting ${n} account${n === 1 ? "" : "s"}` : "Collecting accounts" };
  }
  return loading ? { text: "Syncing", reason: "Loading the map from the database" } : null;
}

export default function App() {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [collectorStatus, setCollectorStatus] = useState<CollectorStatus | null>(null);
  // Graph loads in flight: the toolbar's sync indicator.
  const [graphLoads, setGraphLoads] = useState(0);
  // The status window's tab, or null while it is closed.
  const [noticeLevel, setNoticeLevel] = useState<NoticeLevel | null>(null);
  const [docsOpen, setDocsOpen] = useState(false);
  const closeDocs = useCallback(() => setDocsOpen(false), []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  // Our own loads that failed. They are notices, never toolbar text.
  const [appIssues, setAppIssues] = useState<AppIssues>(NO_APP_ISSUES);
  const setIssue = useCallback(
    (key: keyof AppIssues, on: boolean) => setAppIssues((cur) => (cur[key] === on ? cur : { ...cur, [key]: on })),
    [],
  );
  // What only the browser can see: the API not answering, the stream down.
  const [apiDown, setApiDown] = useState(false);
  const [streamDown, setStreamDown] = useState(false);
  const apiDownRef = useRef(false);
  // The status request has answered once, either way.
  const [statusSettled, setStatusSettled] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  // The account view's account, or null on the overview.
  const [focusedAccount, setFocusedAccount] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [provider, setProvider] = useState<ProviderId>(DEFAULT_PROVIDER);
  const [topologyMode, setTopologyMode] = useState<TopologyMode>(DEFAULT_TOPOLOGY_MODE);
  const goTo = useCallback((mode: TopologyMode) => {
    // The canvas goes away with the map, and the account it had open with it.
    if (mode !== "dynamic") setFocusedAccount(null);
    setTopologyMode(mode);
  }, []);
  // The left menu starts collapsed: the default view favours maximum canvas.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      const blocked = isTyping(e.target) || document.querySelector('[aria-modal="true"]') !== null;
      const action = keyAction(e, topologyModesFor(provider), blocked);
      if (!action) return;
      e.preventDefault();
      setMenuOpen(false);
      if (action === "shortcuts") setShortcutsOpen(true);
      else goTo(action.go);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [provider, goTo]);
  const [detailAlpha, setDetailAlpha] = useState(() => {
    const a = initialDetailAlpha();
    applyDetailAlpha(a, false);
    return a;
  });
  const changeDetailAlpha = useCallback((a: number) => {
    applyDetailAlpha(a);
    setDetailAlpha(a);
  }, []);
  // Route colours the reader picked in Settings > General.
  const [routeColors, setRouteColors] = useState<RouteColors>(initialRouteColors);
  const changeRouteColor = useCallback((key: RouteColorKey, color: string | null) => {
    setRouteColors((prev) => {
      const next = { ...prev };
      if (color) next[key] = color;
      else delete next[key];
      saveRouteColors(next);
      return next;
    });
  }, []);
  // IPAM colours the reader picked in Settings > General (CSS tokens).
  const [ipamColors, setIpamColors] = useState<IpamColors>(initialIpamColors);
  useEffect(() => applyIpamColors(ipamColors), [ipamColors]);
  const changeIpamColor = useCallback((key: IpamColorKey, color: string | null) => {
    setIpamColors((prev) => {
      const next = { ...prev };
      if (color) next[key] = color;
      else delete next[key];
      saveIpamColors(next);
      return next;
    });
  }, []);
  const [theme, setTheme] = useState<Theme>(() => {
    const t = initialTheme();
    applyTheme(t, false);
    return t;
  });
  const changeTheme = useCallback((t: Theme) => {
    applyTheme(t);
    setTheme(t);
  }, []);
  // The board gets a face only once its weights have loaded: canvas text
  // does not reflow when a late font arrives.
  const [font, setFont] = useState<FontId>(() => {
    const f = initialFont();
    applyFont(f, false);
    return f;
  });
  const [boardFont, setBoardFont] = useState(() => fontStack(DEFAULT_FONT_ID));
  const fontPick = useRef(font);
  const changeFont = useCallback((f: FontId) => {
    fontPick.current = f;
    applyFont(f);
    setFont(f);
  }, []);
  useEffect(() => {
    void loadFont(font).then(() => {
      if (fontPick.current === font) setBoardFont(fontStack(font));
    });
  }, [font]);
  // null until the provider's filters have loaded: pruning ticks against an
  // empty list would drop the saved selection on every page load.
  const [loadedFilters, setFilters] = useState<FilterCategory[] | null>(null);
  const filters = useMemo(() => loadedFilters ?? [], [loadedFilters]);
  const [filterSelection, setFilterSelection] = useState<FilterSelection>(() => loadSelection(DEFAULT_PROVIDER));
  // Settings is a window over the map at "#settings/<section>". The map stays
  // mounted under it, so closing it does not rebuild the board.
  const route = useHashRoute();
  const inSettings = isSettingsRoute(route);
  const appRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<TopologyGraphHandle>(null);
  // The map manual's sections, in the theme's board colours.
  const networkAcls = useMemo(() => buildNetworkAcls(graph ?? { nodes: [], edges: [] }), [graph]);
  const securityScopes = useMemo(() => buildSecurityScopes(graph ?? { nodes: [], edges: [] }), [graph]);
  const manualSections = useMemo(
    () => awsMapManual(boardPalette(theme, routeColors), { securityGroups: securityScopes.size > 0, networkAcls: networkAcls.size > 0 }),
    [theme, routeColors, networkAcls, securityScopes],
  );
  // While the manual is expanded, Escape and Alt are its own.
  const [manualCenter, setManualCenter] = useState(false);
  const [legendOpen, setLegendOpen] = useState(initialManualOpen);
  const legendButtonRef = useRef<HTMLButtonElement>(null);
  const toggleLegend = useCallback(() => setLegendOpen((v) => !v), []);
  useEffect(() => saveManualOpen(legendOpen), [legendOpen]);
  // The ingress object whose IngressMapModal is open.
  const [ingressMap, setIngressMap] = useState<IngressMapTarget | null>(null);
  const closeIngressMap = useCallback(() => setIngressMap(null), []);
  // The security window on show: the ACL of a subnet, or the security groups of
  // a subnet or a VPC. Nothing left to show, no window.
  const [security, setSecurity] = useState<{ kind: SecurityKind; ownerId: string } | null>(null);
  const openSecurity = useCallback((kind: SecurityKind, ownerId: string) => setSecurity({ kind, ownerId }), []);
  const closeSecurity = useCallback(() => setSecurity(null), []);
  const openAcl = security?.kind === "acl" ? networkAcls.get(security.ownerId) : undefined;
  const openGroups = security?.kind === "sg" ? securityScopes.get(security.ownerId) : undefined;
  const selectedNode = selection?.kind === "node" ? selection.data : null;
  const staticRef = useRef<ExplorerViewHandle>(null);
  // The explorer's own search: it removes accounts that match nothing.
  const [explorerQuery, setExplorerQuery] = useState("");
  const [ipamPools, setIpamPools] = useState<PoolDef[] | null>(null);
  const [ipamReservations, setIpamReservations] = useState<ReservationDef[]>([]);

  // A response that arrives after its effect was torn down is dropped: two
  // overlapping loads would otherwise rebuild the board twice, the second time
  // after the user has started using it.
  const load = useCallback(
    async (isCurrent: () => boolean = () => true, signal?: AbortSignal) => {
      setGraphLoads((n) => n + 1);
      try {
        const data = await fetchGraph(provider, signal);
        if (!isCurrent()) return;
        setGraph(data);
        setIssue("graph", false);
      } catch (err) {
        if (isCurrent() && (err as Error).name !== "AbortError") setIssue("graph", true);
      } finally {
        setGraphLoads((n) => n - 1);
      }
    },
    [provider, setIssue],
  );

  const loadFilters = useCallback(
    async (isCurrent: () => boolean = () => true, signal?: AbortSignal) => {
      try {
        const data = await fetchFilters(provider, signal);
        if (!isCurrent()) return;
        setFilters(data);
        setIssue("filters", false);
      } catch (err) {
        // The map still works without filters; a warning says why they are missing.
        if (isCurrent() && (err as Error).name !== "AbortError") setIssue("filters", true);
      }
    },
    [provider, setIssue],
  );

  // IP pools are optional: without them the IPAM view uses RFC 1918.
  // Reservations ride on the same `ipam` version, so they load together.
  const loadPools = useCallback(
    async (isCurrent: () => boolean = () => true, signal?: AbortSignal) => {
      const [pools, reservations] = await Promise.allSettled([
        fetchIpamPools(provider, signal),
        fetchIpamReservations(provider, signal),
      ]);
      if (!isCurrent()) return;
      if (pools.status === "fulfilled") setIpamPools(pools.value);
      else if ((pools.reason as Error).name !== "AbortError") setIpamPools([]);
      if (reservations.status === "fulfilled") setIpamReservations(reservations.value);
      const failed = [pools, reservations].some(
        (r) => r.status === "rejected" && (r.reason as Error).name !== "AbortError",
      );
      setIssue("pools", failed);
    },
    [provider, setIssue],
  );

  const loadCollectorStatus = useCallback(
    async (isCurrent: () => boolean = () => true, signal?: AbortSignal) => {
      try {
        const status = await fetchCollectorStatus(provider, signal);
        if (!isCurrent()) return;
        setCollectorStatus(status);
        setStatusSettled(true);
        if (apiDownRef.current) {
          // The API is back: the graph may have failed to load meanwhile.
          apiDownRef.current = false;
          setApiDown(false);
          load(isCurrent, signal);
        }
      } catch (err) {
        if ((err as Error).name === "AbortError" || !isCurrent()) return;
        setStatusSettled(true);
        if (err instanceof ApiUnreachableError) {
          // Keep the last status: it is still what the collector last said.
          apiDownRef.current = true;
          setApiDown(true);
        } else {
          // An API without the endpoint: no warning to show.
          setCollectorStatus(null);
        }
      }
    },
    [provider, load],
  );

  // The collection control writes under /settings: the same probe the
  // settings window makes. Unknown counts as read only until it answers.
  const [settingsAccess, setSettingsAccess] = useState<"write" | "read" | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetchSettingsAccess(abort.signal)
      .then(setSettingsAccess)
      .catch((err) => (err as Error).name !== "AbortError" && setSettingsAccess("read"));
    return () => abort.abort();
  }, []);

  // A write's answer comes back on the stream's collector event, like any status change.
  const changeSchedule = useCallback(
    async (mode: Schedule) => {
      try {
        await putCollectorSchedule(provider, mode);
        setIssue("collect", false);
      } catch (err) {
        setIssue("collect", true);
        throw err;
      }
      void loadCollectorStatus();
    },
    [provider, setIssue, loadCollectorStatus],
  );
  const collectNow = useCallback(async () => {
    try {
      await requestCollection(provider);
      setIssue("collect", false);
    } catch (err) {
      setIssue("collect", true);
      throw err;
    }
    void loadCollectorStatus();
  }, [provider, setIssue, loadCollectorStatus]);

  // No Refresh button: a failed graph load tries again until it works.
  const graphFailed = appIssues.graph;
  useEffect(() => {
    if (!graphFailed) return;
    const timer = window.setInterval(() => void load(), GRAPH_RETRY_MS);
    return () => window.clearInterval(timer);
  }, [graphFailed, load]);

  useEffect(() => {
    setSelection(null);
    setFocusedAccount(null);
    setCollectorStatus(null);
    setStatusSettled(false);
    setAppIssues(NO_APP_ISSUES);
    setFilters(null);
    setIpamPools(null);
    setIpamReservations([]);
    setFilterSelection(loadSelection(provider));
  }, [provider]);

  // Ticks for a deleted category or value are dropped once the list loads.
  useEffect(() => {
    if (!loadedFilters) return;
    setFilterSelection((cur) => {
      const next = pruneSelection(cur, loadedFilters);
      return sameSelection(cur, next) ? cur : next;
    });
  }, [loadedFilters]);

  const changeFilterSelection = useCallback(
    (next: FilterSelection) => {
      setFilterSelection(next);
      saveSelection(provider, next);
    },
    [provider],
  );

  const resetFilter = useCallback(() => changeFilterSelection({}), [changeFilterSelection]);

  useEffect(() => {
    let current = true;
    const isCurrent = () => current;
    // A torn-down effect also stops its download: the graph is several MB.
    const abort = new AbortController();
    load(isCurrent, abort.signal);
    loadFilters(isCurrent, abort.signal);
    loadPools(isCurrent, abort.signal);
    loadCollectorStatus(isCurrent, abort.signal);
    // A short drop is normal (a proxy timeout, a redeploy): only a stream down
    // past the grace time is an alert.
    let downTimer: ReturnType<typeof setTimeout> | null = null;
    let wasDown = false;
    const onConnection = (open: boolean) => {
      if (open) {
        if (downTimer !== null) clearTimeout(downTimer);
        downTimer = null;
        setStreamDown(false);
        if (wasDown) loadCollectorStatus(isCurrent, abort.signal);
        wasDown = false;
        return;
      }
      wasDown = true;
      if (downTimer === null) {
        downTimer = setTimeout(() => {
          if (!current) return;
          setStreamDown(true);
          loadCollectorStatus(isCurrent, abort.signal);
        }, STREAM_GRACE_MS);
      }
    };
    const unsubscribe = subscribeToUpdates(
      () => load(isCurrent, abort.signal),
      () => loadFilters(isCurrent, abort.signal),
      () => loadPools(isCurrent, abort.signal),
      () => loadCollectorStatus(isCurrent, abort.signal),
      onConnection,
    );
    return () => {
      current = false;
      if (downTimer !== null) clearTimeout(downTimer);
      abort.abort();
      unsubscribe();
      setStreamDown(false);
    };
  }, [load, loadFilters, loadPools, loadCollectorStatus]);

  // The account tree and IPAM share the explorer's data and search.
  const isStatic = topologyMode === "static" || topologyMode === "ipam";
  const isIpam = topologyMode === "ipam";
  const isDynamic = !isStatic;
  // The map manual explains the dynamic map only.
  useEffect(() => {
    if (!isDynamic) setManualCenter(false);
  }, [isDynamic]);

  // The canvas starts with the overview rows only. The rest is added per
  // transit gateway when one is opened (see focusSubset).
  const { overview: elements, detail } = useMemo<{
    overview: ElementDefinition[];
    detail: ElementDefinition[];
  }>(() => {
    if (!graph || isStatic) return { overview: [], detail: [] };
    return splitElements(toElements(graph));
  }, [graph, isStatic]);

  const accountSearch = useMemo(() => (graph ? buildAccountSearchList(graph) : []), [graph]);
  const accounts = useMemo(() => (graph ? buildAccountList(graph) : []), [graph]);
  const accountIds = useMemo(() => accounts.map((a) => a.id), [accounts]);
  // A cycle has finished and none runs: the account list is the whole of it.
  const cycleDone = !!collectorStatus?.finishedAt && !collectorStatus?.cycle;
  // New accounts with no tag in a category in use, once a full cycle is in.
  const untagged = useMemo(() => {
    if (!cycleDone || !graph || !loadedFilters) return [];
    const names = new Map(loadedFilters.map((c) => [c.id, c.name]));
    return newUntagged(loadedFilters, accountIds).map((u) => ({
      accountId: u.accountId,
      categories: u.categoryIds.map((id) => names.get(id) ?? id),
    }));
  }, [cycleDone, graph, loadedFilters, accountIds]);
  // The accounts the "Tag new accounts" window lists, fixed when it opens.
  const [tagModal, setTagModal] = useState<string[] | null>(null);
  const problems = useMemo(
    () => collectorProblems(collectorStatus, { apiDown, streamDown }),
    [collectorStatus, apiDown, streamDown],
  );
  // While there is nothing to draw, the main window says why. The first
  // animation to run out of time ends: a load that never answers is an error.
  const drawn = isDynamic ? elements.length > 0 : !!graph && hasResources(graph);
  const basePhase = useMemo(
    () =>
      emptyPhase({
        drawn,
        graphLoaded: graph !== null,
        statusKnown: statusSettled,
        status: collectorStatus,
        notices: buildNotices(problems, appIssues),
      }),
    [drawn, graph, statusSettled, collectorStatus, problems, appIssues],
  );
  const [expired, setExpired] = useState<EmptyPhase | null>(null);
  useEffect(() => {
    setExpired(null);
    const limit = basePhase && PHASE_LIMIT_MS[basePhase];
    if (!limit) return;
    const timer = window.setTimeout(() => setExpired(basePhase), limit);
    return () => window.clearTimeout(timer);
  }, [basePhase]);
  const slow = basePhase === "loading" && expired === "loading";
  const phase: EmptyPhase | null = slow ? "problem" : basePhase === "waiting" && expired === "waiting" ? "idle" : basePhase;
  // A stall is only known by asking again, and a broken service is asked
  // more often so the alert clears soon after it is fixed.
  // An empty map asks often too, so a lost database does not leave it loading.
  const urgentPoll = problems.critical.length > 0 || basePhase !== null;
  useEffect(() => {
    let current = true;
    const timer = setInterval(
      () => loadCollectorStatus(() => current),
      urgentPoll ? STATUS_POLL_URGENT_MS : STATUS_POLL_MS,
    );
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [urgentPoll, loadCollectorStatus]);
  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);
  // Notice id -> when this browser first saw it, for notices with no reported time.
  const noticeSeenRef = useRef(new Map<string, number>());
  const notices = useMemo(
    () => stampNotices(buildNotices(problems, { ...appIssues, slow }, untagged), noticeSeenRef.current, Date.now()),
    [problems, appIssues, slow, untagged],
  );
  // Acknowledgements are per browser. One whose notice is gone is dropped,
  // so the same problem coming back counts again. Only once the status has
  // answered: before that every notice looks gone.
  const [acked, setAcked] = useState<ReadonlySet<string>>(() => loadAcks(DEFAULT_PROVIDER));
  useEffect(() => setAcked(loadAcks(provider)), [provider]);
  const statusKnown = statusSettled;
  useEffect(() => {
    if (!statusKnown) return;
    setAcked((cur) => {
      const next = pruneAcks(cur, notices);
      if (next !== cur) saveAcks(provider, next);
      return next;
    });
  }, [notices, statusKnown, provider]);
  // Adds accounts to the baseline of every category in use that does not
  // know them yet, so they stop counting as new for every viewer.
  const rememberAccounts = useCallback(
    async (ids: readonly string[]) => {
      // A save sends the whole category, so start from the stored copy:
      // another viewer's tag edit may not have reached this browser yet.
      const latest = await fetchFilters(provider).catch(() => loadedFilters ?? []);
      const due = latest.filter(
        (c) => categoryInUse(c) && ids.some((id) => !(c.knownAccountIds ?? []).includes(id)),
      );
      if (!due.length) return;
      try {
        await Promise.all(due.map((c) => saveFilter(provider, withBaseline(c, ids))));
      } finally {
        await loadFilters();
      }
    },
    [loadedFilters, provider, loadFilters],
  );
  const acknowledge = useCallback(
    (ids: string[]) => {
      // The per-browser ack still hides it for a viewer who cannot write.
      setAcked((cur) => {
        const next = new Set([...cur, ...ids]);
        saveAcks(provider, next);
        return next;
      });
      if (ids.some((id) => id.startsWith(UNTAGGED_NOTICE))) {
        void rememberAccounts(untagged.map((u) => u.accountId)).catch(() => undefined);
      }
    },
    [provider, rememberAccounts, untagged],
  );
  const noticeCounts = useMemo(() => {
    const c = countByLevel(notices, acked);
    return { error: c.error.open, warning: c.warning.open, info: c.info.open };
  }, [notices, acked]);
  // A sign-in the collector waits for: mark the tab, and open the window on
  // the warnings the first time a new one appears, so the link is one click away.
  const pendingIds = notices.filter((n) => n.detail?.kind === "signin").map((n) => n.id);
  const signInWaiting = pendingIds.some((id) => !acked.has(id));
  const pendingKey = pendingIds.join(",");
  useTabAttention(pendingIds.length > 0);
  useEffect(() => {
    if (pendingKey) setNoticeLevel("warning");
  }, [pendingKey]);

  // With nothing on the map, an error opens the status window: once per
  // problem, and not for one the reader has acknowledged.
  const problem = phase === "problem" ? notices.find((n) => n.level === "error") : undefined;
  const openError = notices.some((n) => n.level === "error" && !isAcked(n, acked));
  const problemShown = useRef(false);
  useEffect(() => {
    if (phase !== "problem") {
      problemShown.current = false;
      return;
    }
    if (!openError || problemShown.current) return;
    problemShown.current = true;
    setNoticeLevel("error");
  }, [phase, openError]);

  // The accounts the filter leaves in the shared transit gateway tier. The
  // set keeps its identity while the ticks are unchanged, so the canvas only
  // re-lays out on a real change.
  const sharedAccountFilter = useMemo(
    () => allowedAccounts(filterSelection, filters, accountIds),
    [filterSelection, filters, accountIds],
  );
  const filterSummary = useMemo(() => {
    if (!sharedAccountFilter) return null;
    const shared = accounts.filter((a) => a.shared);
    return { shown: shared.filter((a) => sharedAccountFilter.has(a.id)).length, total: shared.length };
  }, [sharedAccountFilter, accounts]);

  // Every save goes through the baseline rule: the first tag in a category
  // makes every account on the map known to it.
  const handleSaveFilter = useCallback(
    async (category: FilterCategory) => {
      const before = loadedFilters?.find((c) => c.id === category.id);
      await saveFilter(provider, baselineOnSave(before, category, accountIds));
      await loadFilters();
    },
    [provider, loadFilters, loadedFilters, accountIds],
  );

  // Categories in use from before the baseline existed get one, once, after
  // a full cycle. A viewer without write access leaves them as they are, and
  // they remind about nobody.
  const seededRef = useRef(new Set<string>());
  useEffect(() => {
    if (!cycleDone || !graph || !loadedFilters || !accountIds.length) return;
    const due = loadedFilters.filter(
      (c) => categoryInUse(c) && c.knownAccountIds == null && !seededRef.current.has(`${provider}/${c.id}`),
    );
    if (!due.length) return;
    due.forEach((c) => seededRef.current.add(`${provider}/${c.id}`));
    const dueIds = new Set(due.map((c) => c.id));
    // From the stored copy, as in rememberAccounts.
    void fetchFilters(provider)
      .then((latest) =>
        Promise.all(
          latest
            .filter((c) => dueIds.has(c.id) && categoryInUse(c) && c.knownAccountIds == null)
            .map((c) => saveFilter(provider, withBaseline(c, accountIds))),
        ),
      )
      .then(() => loadFilters())
      .catch(() => undefined);
  }, [cycleDone, graph, loadedFilters, accountIds, provider, loadFilters]);

  const handleDeleteFilter = useCallback(
    async (id: string) => {
      await deleteFilter(provider, id);
      await loadFilters();
    },
    [provider, loadFilters],
  );

  const handleSavePool = useCallback(
    async (pool: PoolDef) => {
      await saveIpamPool(provider, pool);
      await loadPools();
    },
    [provider, loadPools],
  );

  const handleSaveReservation = useCallback(
    async (r: ReservationDef) => {
      await saveIpamReservation(provider, r);
      await loadPools();
    },
    [provider, loadPools],
  );

  const handleDeleteReservation = useCallback(
    async (id: string) => {
      await deleteIpamReservation(provider, id);
      await loadPools();
    },
    [provider, loadPools],
  );

  const handleDeletePool = useCallback(
    async (id: string) => {
      await deleteIpamPool(provider, id);
      await loadPools();
    },
    [provider, loadPools],
  );

  // The map under the settings page is out of reach of the keyboard and of
  // assistive technology while the page is up.
  useEffect(() => {
    const el = appRef.current;
    if (!el) return;
    if (inSettings) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }, [inSettings]);

  const handleSelect = useCallback((sel: Selection) => {
    setSelection(sel);
  }, []);

  // The canvas reports every open and close of the account view.
  const handleFocusAccount = useCallback((accountId: string) => {
    graphRef.current?.focusAccount(accountId);
  }, []);

  const handleShowAll = useCallback(() => {
    graphRef.current?.showAllTgws();
  }, []);

  return (
    <>
    <div className="app" ref={appRef}>
      <Toolbar
        // The account tree and IPAM carry their search in their own strip.
        search={
          isStatic ? undefined : (
            <TgwSearch items={accountSearch} focusedId={focusedAccount} onFocus={handleFocusAccount} onQueryChange={setSearchQuery} />
          )
        }
        onShowAll={handleShowAll}
        canShowAll={focusedAccount !== null}
        canCollapseAll={!isIpam}
        canFit={!isIpam}
        onCollapseAll={() =>
          isStatic ? staticRef.current?.collapseAll() : graphRef.current?.collapseAll()
        }
        onFit={() => (isStatic ? staticRef.current?.fit() : graphRef.current?.fit())}
        collect={
          <CollectControl
            status={apiDown || !statusSettled ? null : collectorStatus}
            canWrite={settingsAccess === "write"}
            onSchedule={changeSchedule}
            onCollect={collectNow}
          />
        }
        counts={noticeCounts}
        urgentWarning={signInWaiting}
        sync={syncLabel(apiDown ? null : collectorStatus, graphLoads > 0)}
        onNotices={setNoticeLevel}
        theme={theme}
        onThemeChange={changeTheme}
      />
      <div className="main">
        <SideMenu
          provider={provider}
          onProviderChange={setProvider}
          topologyMode={topologyMode}
          onTopologyModeChange={goTo}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          filters={filters}
          accountIds={accountIds}
          filterSelection={filterSelection}
          onFilterSelectionChange={changeFilterSelection}
          filterSummary={filterSummary}
          onManageFilters={() => openSettings("settings/categories")}
          legend={isDynamic ? { open: legendOpen, onToggle: toggleLegend, buttonRef: legendButtonRef } : undefined}
          onOpenDocs={() => setDocsOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenSettings={() => openSettings("settings/general")}
        />
        {isStatic ? (
          graph && (
            <ExplorerView
              ref={staticRef}
              space={isIpam ? "ipam" : "tree"}
              onShowInTree={() => goTo("static")}
              onBackToIpam={() => goTo("ipam")}
              graph={graph}
              query={explorerQuery}
              onQueryChange={setExplorerQuery}
              allowedAccounts={sharedAccountFilter}
              pools={ipamPools}
              reservations={ipamReservations}
              onSaveReservation={handleSaveReservation}
              onDeleteReservation={handleDeleteReservation}
              onSelect={handleSelect}
              onEditPools={() => openSettings("settings/ip-pools")}
              onClearQuery={() => setExplorerQuery("")}
            />
          )
        ) : (
          <TopologyGraph
            ref={graphRef}
            elements={elements}
            detail={detail}
            theme={theme}
            routeColors={routeColors}
            font={boardFont}
            onSelect={handleSelect}
            sharedAccountFilter={sharedAccountFilter}
            onResetFilter={resetFilter}
            onAccountChange={setFocusedAccount}
            onOpenIngressMap={setIngressMap}
            onOpenSecurity={openSecurity}
            searchQuery={searchQuery}
          />
        )}
        {/* IPAM has no detail window. */}
        {!isIpam && (
          <InfoPanel
            selection={selection}
            paused={inSettings || manualCenter || !!ingressMap || !!openAcl || !!openGroups}
            raised={!!ingressMap}
            networkAcl={selectedNode ? networkAcls.get(selectedNode.id) : undefined}
            securityGroupCount={selectedNode?.label === "Subnet" ? securityScopes.get(selectedNode.id)?.count : undefined}
            onOpenSecurity={openSecurity}
            pinned={topologyMode === "static"}
          />
        )}
        {isDynamic && legendOpen && (
          <MapManual sections={manualSections} onClose={toggleLegend} buttonRef={legendButtonRef} paused={inSettings} raised={!!ingressMap} onCenterChange={setManualCenter} />
        )}
        {phase && (
          <EmptyMap
            phase={phase}
            cycle={collectorStatus?.cycle}
            problem={problem}
            onOpenNotices={() => setNoticeLevel(problem ? "error" : firstOpenLevel(noticeCounts))}
          />
        )}
        {ingressMap && (
          <IngressMapModal target={ingressMap} theme={theme} routeColors={routeColors} font={boardFont} onSelect={handleSelect} onClose={closeIngressMap} />
        )}
        {openAcl && security && <NetworkAclWindow acl={openAcl} subnetId={security.ownerId} theme={theme} onClose={closeSecurity} />}
        {openGroups && graph && (
          <SecurityGroupsWindow key={security?.ownerId} scope={openGroups} graph={graph} theme={theme} routeColors={routeColors} onClose={closeSecurity} />
        )}
      </div>
    </div>
    {inSettings && (
      <SettingsDialog
        route={route}
        theme={theme}
        onThemeChange={changeTheme}
        font={font}
        onFontChange={changeFont}
        detailAlpha={detailAlpha}
        onDetailAlphaChange={changeDetailAlpha}
        routeColors={routeColors}
        routeColorDefaults={boardPalette(theme)}
        onRouteColorChange={changeRouteColor}
        ipamColors={ipamColors}
        onIpamColorChange={changeIpamColor}
        providerName={PROVIDERS.find((p) => p.id === provider)?.name ?? provider}
        categories={loadedFilters}
        accounts={accounts}
        onSave={handleSaveFilter}
        onDelete={handleDeleteFilter}
        pools={ipamPools}
        onSavePool={handleSavePool}
        onDeletePool={handleDeletePool}
        onClose={closeSettings}
      />
    )}
    {tagModal && (
      <TagAccountsModal
        accountIds={tagModal}
        categories={loadedFilters}
        accounts={accounts}
        parked={inSettings}
        onSave={handleSaveFilter}
        onManage={() => openSettings("settings/categories")}
        onDone={(ids) => {
          setTagModal(null);
          void rememberAccounts(ids).catch(() => undefined);
        }}
        onClose={() => setTagModal(null)}
      />
    )}
    {docsOpen && <DocsModal onClose={closeDocs} />}
    {shortcutsOpen && (
      <ShortcutsModal groups={shortcutGroups(topologyMode, topologyModesFor(provider), AWS_SHORTCUTS)} onClose={closeShortcuts} />
    )}
    {noticeLevel && (
      <NoticesModal
        notices={notices}
        acked={acked}
        level={noticeLevel}
        onLevel={setNoticeLevel}
        onAcknowledge={acknowledge}
        onTagAccounts={(ids) => {
          setNoticeLevel(null);
          setTagModal(ids);
        }}
        names={accountNames}
        updatedAt={collectorStatus?.updatedAt ?? null}
        onClose={() => setNoticeLevel(null)}
      />
    )}
    </>
  );
}
