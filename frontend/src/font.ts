// The UI and board font face. Sizes stay fixed: the board's boxes are laid
// out for them. The default face is loaded in main.tsx; the others load the
// first time they are picked.

export type FontId = "atkinson" | "inter" | "plex" | "system";

const SYSTEM = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export const FONTS: { id: FontId; name: string; stack: string; load?: () => Promise<unknown> }[] = [
  { id: "atkinson", name: "Atkinson", stack: `"Atkinson Hyperlegible Next", ${SYSTEM}` },
  {
    id: "inter",
    name: "Inter",
    stack: `"Inter", ${SYSTEM}`,
    load: () =>
      Promise.all([
        import("@fontsource/inter/latin-400.css"),
        import("@fontsource/inter/latin-600.css"),
        import("@fontsource/inter/latin-700.css"),
      ]),
  },
  {
    id: "plex",
    name: "IBM Plex Sans",
    stack: `"IBM Plex Sans", ${SYSTEM}`,
    load: () =>
      Promise.all([
        import("@fontsource/ibm-plex-sans/latin-400.css"),
        import("@fontsource/ibm-plex-sans/latin-600.css"),
        import("@fontsource/ibm-plex-sans/latin-700.css"),
      ]),
  },
  { id: "system", name: "System", stack: SYSTEM },
];

export const DEFAULT_FONT: FontId = "atkinson";

const STORAGE_KEY = "kladograph-font";

export function fontStack(id: FontId): string {
  return (FONTS.find((f) => f.id === id) ?? FONTS[0]).stack;
}

export function initialFont(): FontId {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (FONTS.some((f) => f.id === saved)) return saved as FontId;
  } catch {
    // Storage can be blocked; the default face applies.
  }
  return DEFAULT_FONT;
}

// Resolves once the face's weights are ready, so the canvas board, which
// cannot reflow on a late font, is redrawn with the right metrics.
export async function loadFont(id: FontId): Promise<void> {
  const font = FONTS.find((f) => f.id === id);
  if (!font) return;
  try {
    await font.load?.();
    await Promise.all(["400", "600", "700"].map((w) => document.fonts?.load(`${w} 16px ${font.stack}`)));
  } catch {
    // A face that fails to load falls back to the system stack.
  }
}

export function applyFont(id: FontId, remember = true): void {
  document.documentElement.style.setProperty("--font-ui", fontStack(id));
  if (!remember) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Not saved this time; the choice still holds for this visit.
  }
}
