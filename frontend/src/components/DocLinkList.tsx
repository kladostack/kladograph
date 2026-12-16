import type { DocLink } from "../docLinks";

// Links out of the app: a name, one line on what is there, and an arrow that
// says it opens in a new tab.
export default function DocLinkList({ links }: { links: readonly DocLink[] }) {
  return (
    <ul className="doc-links">
      {links.map((l) => (
        <li key={l.name}>
          <a href={l.url} target="_blank" rel="noreferrer">
            <span className="doc-link-text">
              <span className="doc-link-name">{l.name}</span>
              <span className="doc-link-hint">{l.text}</span>
            </span>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 5h8v8M15 5 5.5 14.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </li>
      ))}
    </ul>
  );
}
