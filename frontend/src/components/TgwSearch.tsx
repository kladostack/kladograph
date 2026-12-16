import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { AccountSearchItem } from "../providers/aws/graphModel";
import { accountInitials } from "./panelChrome";

interface Props {
  items: AccountSearchItem[];
  focusedId: string | null;
  onFocus: (id: string) => void;
  // Every change of the text; the overview marks the matching account cards.
  onQueryChange?: (query: string) => void;
}

// Shortest query that lists accounts.
const MIN_CHARS = 2;

// The text with the typed characters marked (the first match, any case).
function Marked({ text, q }: { text: string; q: string }) {
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="search-mark">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// Toolbar search over accounts. Nothing is listed until there is a query;
// matches drop down under the field. A pick opens that account's detailed view
// and clears the text. Escape or a click elsewhere only closes the list: the
// text stays, and so do the card marks it drives on the overview.
export default function TgwSearch({ items, focusedId, onFocus, onQueryChange }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(false);
  const [kbd, setKbd] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const listed = useMemo(
    () => (q.length >= MIN_CHARS ? items.filter((a) => `${a.name} ${a.accountId}`.toLowerCase().includes(q)) : []),
    [items, q],
  );
  const kbdIndex = listed.length === 0 ? -1 : Math.min(kbd, listed.length - 1);
  const kbdId = kbdIndex >= 0 ? listed[kbdIndex].accountId : null;
  const showResults = active && q.length >= MIN_CHARS;

  function changeQuery(next: string) {
    setQuery(next);
    onQueryChange?.(next);
  }

  useEffect(() => {
    if (!kbdId || !listRef.current) return;
    const row = listRef.current.querySelector(`[data-account-id="${CSS.escape(kbdId)}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [kbdId]);

  // The canvas can swallow the mousedown that would blur the field, so a
  // press anywhere outside the search closes the list itself.
  useEffect(() => {
    if (!showResults) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setActive(false);
      inputRef.current?.blur();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [showResults]);

  // Ctrl+K (Cmd+K on a Mac) jumps to the field from anywhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function pick(item: AccountSearchItem) {
    onFocus(item.accountId);
    changeQuery("");
    setActive(false);
    inputRef.current?.blur();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      setActive(false);
      inputRef.current?.blur();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
    if (listed.length === 0) return;
    e.preventDefault();
    const cur = Math.min(kbd, listed.length - 1);
    if (e.key === "ArrowDown") setKbd(Math.min(cur + 1, listed.length - 1));
    else if (e.key === "ArrowUp") setKbd(Math.max(cur - 1, 0));
    else pick(listed[cur]);
  }

  return (
    <div className="tgw-search" ref={rootRef}>
      <svg className="tgw-search-icon" viewBox="0 0 20 20" aria-hidden="true" onClick={() => inputRef.current?.focus()}>
        <circle cx="8.5" cy="8.5" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="m12.5 12.5 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
      <input
        ref={inputRef}
        type="search"
        placeholder="Search accounts"
        value={query}
        onChange={(e) => {
          changeQuery(e.target.value);
          setKbd(0);
          setActive(true);
        }}
        onFocus={() => setActive(true)}
        onBlur={() => setActive(false)}
        onKeyDown={onKeyDown}
        aria-label="Search accounts"
        aria-expanded={showResults}
        aria-controls="tgw-search-results"
        role="combobox"
      />
      {!query && (
        <kbd className="search-shortcut" aria-hidden="true">
          {IS_MAC ? "⌘" : "Ctrl"} K
        </kbd>
      )}
      {showResults && (
        // mousedown is cancelled so a click on a row does not blur the field first.
        <div
          className="tgw-results"
          id="tgw-search-results"
          ref={listRef}
          role="listbox"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="search-head">
            <span>Accounts</span>
            <span className="search-count">{listed.length}</span>
          </div>
          {listed.length === 0 && <div className="search-empty">No account matches "{query.trim()}"</div>}
          {listed.map((acct) => {
            const focused = acct.accountId === focusedId;
            const keyboard = acct.accountId === kbdId;
            return (
              <button
                key={acct.accountId}
                type="button"
                role="option"
                aria-selected={keyboard}
                data-account-id={acct.accountId}
                className={`search-row${focused ? " active" : ""}${keyboard ? " kbd" : ""}`}
                title={acct.accountId}
                onMouseMove={() => setKbd(listed.indexOf(acct))}
                onClick={() => pick(acct)}
              >
                <span className="account-badge account-badge-sm" aria-hidden="true">
                  {accountInitials(acct.name)}
                </span>
                <span className="search-row-name">
                  <Marked text={acct.name} q={q} />
                </span>
                {acct.name !== acct.accountId && (
                  <span className="search-row-id">
                    <Marked text={acct.accountId} q={q} />
                  </span>
                )}
                {keyboard && (
                  <kbd className="search-row-enter" aria-hidden="true">
                    ↵
                  </kbd>
                )}
              </button>
            );
          })}
          <div className="search-foot" aria-hidden="true">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> to navigate
            </span>
            <span>
              <kbd>↵</kbd> to open
            </span>
            <span>
              <kbd>esc</kbd> to close
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
