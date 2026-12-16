import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

export interface SearchOption {
  id: string;
  label: string;
  // Extra text the search matches (an account id under its name).
  sub?: string;
}

interface Props {
  options: readonly SearchOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  label: string;
}

// A select you can type into: the list under it scrolls and narrows to the
// options whose name or id holds what was typed. Arrows move, Enter picks,
// Escape puts the field back.
export default function SearchSelect({ options, value, onChange, placeholder, disabled, label }: Props) {
  const listId = useId();
  const selected = options.find((o) => o.id === value);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.sub ?? "").toLowerCase().includes(q));
  }, [options, text]);

  useEffect(() => setActive(0), [text, open]);
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (o: SearchOption) => {
    onChange(o.id);
    setText("");
    setOpen(false);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(shown.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      if (open && shown[active]) {
        e.preventDefault();
        pick(shown[active]);
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setText("");
      setOpen(false);
    }
  };

  return (
    <div className={`ipam-combo${open ? " is-open" : ""}`}>
      <input
        className="ipam-input ipam-combo-input"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        disabled={disabled}
        value={open ? text : selected ? `${selected.label}${selected.sub ? ` (${selected.sub})` : ""}` : ""}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setText("");
        }}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKey}
      />
      <span className="ipam-combo-caret" aria-hidden="true" />
      {open && (
        <ul className="ipam-combo-list" id={listId} role="listbox" ref={listRef}>
          {shown.length === 0 ? (
            <li className="ipam-combo-empty">No match.</li>
          ) : (
            shown.map((o, i) => (
              <li
                key={o.id}
                role="option"
                aria-selected={o.id === value}
                className={`${i === active ? "is-active" : ""}${o.id === value ? " is-on" : ""}`}
                // Picked before the input's blur closes the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span>{o.label}</span>
                {o.sub && <span className="ipam-dim">{o.sub}</span>}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
