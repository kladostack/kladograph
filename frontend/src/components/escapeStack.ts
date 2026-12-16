// One Escape for the whole app. Every panel, window, or modal that Escape steps
// back (rolls up, docks, closes) is a layer here, and Escape goes to the layer
// opened or used last. A component never adds its own window Escape listener;
// a test enforces it.
//
// The listener is on window in the bubble phase, so an inner control that owns
// Escape (a search, a picker, the left menu's card) acts first and marks the key
// handled (`preventDefault` or `stopPropagation`).

export type EscapeHandler = () => boolean | void;

export interface EscapeOptions {
  // Take Escape while focus is in a text field. Modals do: Escape closes them
  // from anywhere. Panels do not: the field keeps the key.
  fromInputs?: boolean;
  // Under every other layer: the map's own dismiss.
  base?: boolean;
}

export interface EscapeLayer {
  // Put the layer on top: it was just opened or used.
  raise: () => void;
  remove: () => void;
}

interface Entry {
  handler: EscapeHandler;
  fromInputs: boolean;
  base: boolean;
  order: number;
}

// Containers whose own controls close themselves first.
const OWNS_ESCAPE = ".menu-flyout, .tgw-search";

interface KeyLike {
  key: string;
  defaultPrevented: boolean;
  target: EventTarget | null;
  preventDefault: () => void;
  stopImmediatePropagation: () => void;
}

function isEditable(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function ownsEscape(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return !!target.closest(OWNS_ESCAPE);
}

export class EscapeStack {
  private entries = new Set<Entry>();
  private tick = 0;

  add(handler: EscapeHandler, options: EscapeOptions = {}): EscapeLayer {
    const entry: Entry = {
      handler,
      fromInputs: !!options.fromInputs,
      base: !!options.base,
      order: ++this.tick,
    };
    this.entries.add(entry);
    this.changed();
    return {
      raise: () => {
        if (this.entries.has(entry)) entry.order = ++this.tick;
      },
      remove: () => {
        this.entries.delete(entry);
        this.changed();
      },
    };
  }

  get size(): number {
    return this.entries.size;
  }

  // Top first: the newest panel, the base layers last.
  private ordered(): Entry[] {
    return [...this.entries].sort((a, b) => Number(a.base) - Number(b.base) || b.order - a.order);
  }

  handle(e: KeyLike): boolean {
    if (e.key !== "Escape" || e.defaultPrevented || ownsEscape(e.target)) return false;
    const editable = isEditable(e.target);
    for (const entry of this.ordered()) {
      if (editable && !entry.fromInputs) continue;
      // A layer that had nothing to step back passes the key down.
      if (entry.handler() === false) continue;
      e.preventDefault();
      e.stopImmediatePropagation();
      return true;
    }
    return false;
  }

  // The window stack attaches its listener while any layer exists.
  protected changed(): void {}
}

class WindowEscapeStack extends EscapeStack {
  private listening = false;
  private readonly onKey = (e: KeyboardEvent) => {
    this.handle(e);
  };

  protected changed(): void {
    if (typeof window === "undefined") return;
    const want = this.size > 0;
    if (want === this.listening) return;
    this.listening = want;
    if (want) window.addEventListener("keydown", this.onKey);
    else window.removeEventListener("keydown", this.onKey);
  }
}

export const escapeStack: EscapeStack = new WindowEscapeStack();

// For code outside React (the Cytoscape host): register, and remove on teardown.
export function addEscapeLayer(handler: EscapeHandler, options: EscapeOptions = {}): EscapeLayer {
  return escapeStack.add(handler, options);
}
