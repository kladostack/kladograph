import { useEffect, useRef } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// Toolbar search of the explorer. Every keystroke narrows the tree: accounts
// with no match leave the screen. Escape clears.
export default function ExplorerSearch({ value, onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="tgw-search x-search">
      <svg className="tgw-search-icon" viewBox="0 0 20 20" aria-hidden="true" onClick={() => inputRef.current?.focus()}>
        <circle cx="8.5" cy="8.5" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="m12.5 12.5 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
      <input
        ref={inputRef}
        type="search"
        placeholder="Name, id, IP or CIDR (vpc: subnet: tgw: account:)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onChange("");
            inputRef.current?.blur();
          }
        }}
        aria-label="Search accounts, VPCs, subnets, transit gateways and address ranges"
      />
      {!value && (
        <kbd className="search-shortcut" aria-hidden="true">
          {IS_MAC ? "⌘" : "Ctrl"} K
        </kbd>
      )}
    </div>
  );
}
