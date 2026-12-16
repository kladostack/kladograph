import { useEffect } from "react";

import { attentionTitle } from "../collectorStatus";

// An orange disc with an exclamation mark: the tab icon while a sign-in waits.
const ATTENTION_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
      '<circle cx="16" cy="16" r="15" fill="#EA580C"/>' +
      '<rect x="14" y="7" width="4" height="12" rx="2" fill="#fff"/>' +
      '<circle cx="16" cy="24" r="2.4" fill="#fff"/></svg>',
  );

// Marks the browser tab (title and icon) while `active`, so a sign-in the
// collector waits for is noticed from another tab. Restores both after.
export function useTabAttention(active: boolean): void {
  useEffect(() => {
    document.title = attentionTitle(document.title, active);
    if (!active) return;
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = ATTENTION_ICON;
    link.dataset.attention = "true";
    const previous = [...document.querySelectorAll<HTMLLinkElement>("link[rel~='icon']")];
    previous.forEach((l) => l.remove());
    document.head.appendChild(link);
    return () => {
      document.title = attentionTitle(document.title, false);
      link.remove();
      previous.forEach((l) => document.head.appendChild(l));
    };
  }, [active]);
}
