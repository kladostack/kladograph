// Keyboard and mouse shortcuts: the rows every provider shares, the order the
// window lists them in, and what a key does. Each view's own rows come from its
// provider.
import type { TopologyMode, TopologyModeInfo } from "./topology";

export interface ShortcutRow {
  // Keys or gestures, each printed as a key cap.
  keys: string[];
  name: string;
  text: string;
}

export interface ShortcutGroup {
  title: string;
  rows: readonly ShortcutRow[];
}

const EVERYWHERE: readonly ShortcutRow[] = [
  { keys: ["Esc"], name: "Step back", text: "Closes or steps back the window or panel used last, then the next one, then clears the selection." },
  { keys: ["Ctrl", "K"], name: "Search", text: "Goes to the search field of the view. Cmd on a Mac." },
  { keys: ["1", "to", "3"], name: "Switch the view", text: "Dynamic map, Account tree, IPAM, as in the Layout menu." },
  { keys: ["?"], name: "This window", text: "Opens the keyboard and mouse shortcuts." },
];

// The view on screen first, then what works everywhere, then the other views.
export function shortcutGroups(
  current: TopologyMode,
  modes: readonly TopologyModeInfo[],
  byView: Readonly<Record<TopologyMode, readonly ShortcutRow[]>>,
): ShortcutGroup[] {
  const of = (m: TopologyModeInfo): ShortcutGroup => ({ title: m.name, rows: byView[m.id] });
  const views = modes.filter((m) => m.available);
  const everywhere = { title: "Everywhere", rows: EVERYWHERE };
  return [...views.filter((m) => m.id === current).map(of), everywhere, ...views.filter((m) => m.id !== current).map(of)];
}

export type KeyAction = "shortcuts" | { go: TopologyMode };

type Key = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">;

// `blocked`: the reader is typing, or a window is open and has its own keys.
export function keyAction(e: Key, modes: readonly TopologyModeInfo[], blocked: boolean): KeyAction | null {
  if (blocked || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "?") return "shortcuts";
  const mode = modes.find((m) => m.available && m.key === e.key);
  return mode ? { go: mode.id } : null;
}

// Inputs that take no text, so a key pressed on one is still a shortcut: the
// Layout menu's radio keeps the focus after a pick.
const NOT_TEXT = new Set(["radio", "checkbox", "button", "submit", "reset"]);

export function isTyping(target: unknown): boolean {
  const el = target as Partial<HTMLInputElement> | null;
  const tag = el?.tagName?.toLowerCase();
  if (tag === "input") return !NOT_TEXT.has(el?.type ?? "text");
  return tag === "textarea" || tag === "select" || !!el?.isContentEditable;
}
