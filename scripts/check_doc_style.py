#!/usr/bin/env python3
"""Check the documentation's writing rules. Exit 1 with one line per finding.

- No semicolons joining clauses.
- A colon only at the end of a line that introduces a list, a table, or a code
  block.
- No parenthetical asides.
- On user pages, AWS object names are written as the map shows them, in Title
  Case: Transit Gateways, Customer Gateways, Load Balancers.

Code (fenced and inline), link targets, URLs, and HTML comments are ignored.
Run from the repository root: `python3 scripts/check_doc_style.py`.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

PAGES = ["doc", "README.md", "CONTRIBUTING.md", "SECURITY.md", "backend/README.md", "frontend/README.md", "deploy"]
# Generated pages are checked through their sources.
GENERATED = {"doc/install/helm/README.md", "deploy/helm/kladograph/README.md"}


# User pages, where object names follow the map's Title Case.
USER_PAGES = ("doc/README.md", "doc/architecture.md", "doc/install/", "doc/operator-manual/",
              "doc/user-guide/", "doc/reference/", "doc/releases/", "README.md", "deploy/helm/docs/")
OBJECT_NAMES = ["Transit Gateway", "Customer Gateway", "VPN Gateway", "NAT Gateway", "Internet Gateway",
                "Direct Connect Gateway", "API Gateway", "Load Balancer", "Route Table", "VPN Connection"]
# A lowercase or mixed-case spelling of one of them, singular or plural.
OBJECT_RE = re.compile(r"\b(" + "|".join(n.replace(" ", r"[ -]") for n in OBJECT_NAMES) + r")(s?)\b", re.IGNORECASE)


def bad_object_names(line: str) -> list[str]:
    return [m.group(0) for m in OBJECT_RE.finditer(line) if m.group(1) not in OBJECT_NAMES]


def files() -> list[Path]:
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard", *PAGES],
                         capture_output=True, text=True, check=True).stdout.split()
    # A file deleted but not yet committed is still in the index.
    return [Path(f) for f in out if f.endswith((".md", ".gotmpl")) and f not in GENERATED and Path(f).is_file()]


def strip(line: str) -> str:
    line = re.sub(r"`[^`]*`", "``", line)
    line = re.sub(r"\]\([^)]*\)", "]", line)
    line = re.sub(r"https?://\S+", "", line)
    line = re.sub(r"\{\{.*?\}\}", "", line)
    return line


def introduces(lines: list[str], i: int) -> bool:
    for nxt in lines[i + 1:]:
        if nxt.strip():
            return bool(re.match(r"\s*([-*] |\d+\. |\||```)", nxt))
    return False


def check(path: Path) -> list[str]:
    found: list[str] = []
    lines = path.read_text(encoding="utf-8").splitlines()
    fence = comment = False
    for i, raw in enumerate(lines):
        if raw.lstrip().startswith("```"):
            fence = not fence
            continue
        if "<!--" in raw:
            comment = "-->" not in raw
            continue
        if comment:
            comment = "-->" not in raw
            continue
        if fence or not raw.strip():
            continue
        line = strip(raw)
        where = f"{path}:{i + 1}"
        if ";" in line:
            found.append(f"{where}: semicolon: {raw.strip()[:100]}")
        if "(" in line or ")" in line:
            found.append(f"{where}: parentheses: {raw.strip()[:100]}")
        if str(path).startswith(USER_PAGES):
            for name in bad_object_names(line):
                found.append(f"{where}: object name {name!r} is written in Title Case: {raw.strip()[:80]}")
        text = line.rstrip()
        # A table row's cells are checked as prose; a line ending in ":" must introduce something.
        colons = [m.start() for m in re.finditer(r":(?=\s|$)", text)]
        for c in colons:
            at_end = c == len(text) - 1
            if not (at_end and introduces(lines, i)):
                found.append(f"{where}: colon: {raw.strip()[:100]}")
                break
    return found


def values_comments(path: Path) -> list[str]:
    """The `# --` comments become the Helm values table: same rules."""
    found: list[str] = []
    for i, raw in enumerate(path.read_text(encoding="utf-8").splitlines()):
        text = raw.strip()
        if not text.startswith("#") or text.startswith("# @default"):
            continue
        line = strip(text.lstrip("#").removeprefix(" --"))
        # A helm-docs type hint such as "(bool)" is syntax, not an aside.
        line = re.sub(r"^\s*\((?:bool|int|string|list|object|float)\)", "", line)
        where = f"{path}:{i + 1}"
        if ";" in line:
            found.append(f"{where}: semicolon: {text[:100]}")
        if "(" in line or ")" in line:
            found.append(f"{where}: parentheses: {text[:100]}")
        if re.search(r":(?=\s|$)", line):
            found.append(f"{where}: colon: {text[:100]}")
    return found


def main() -> int:
    findings = [f for path in files() for f in check(path)]
    findings += values_comments(Path("deploy/helm/kladograph/values.yaml"))
    print("\n".join(findings) or "Documentation style: OK")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
