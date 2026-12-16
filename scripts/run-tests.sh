#!/usr/bin/env bash
# Run the project's tests locally, the way CI runs them.
#
#   scripts/run-tests.sh                 # everything
#   scripts/run-tests.sh unit            # backend and frontend unit tests, with coverage
#   scripts/run-tests.sh integration     # backend integration tests (throwaway Memgraph)
#   scripts/run-tests.sh e2e             # end-to-end tests in a browser (throwaway Memgraph)
#   scripts/run-tests.sh checks          # versions, docs style, the version script's tests
#   scripts/run-tests.sh unit e2e        # any combination, in that order
#
# integration and e2e each start their own Memgraph container on a free port
# (7688, 7689), wipe it, and remove it afterwards. Your own Memgraph on 7687 is
# never touched. Needs docker or podman, uv, and node. Full guide:
# doc/developer-guide/testing/README.md
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MEMGRAPH_IMAGE="${MEMGRAPH_IMAGE:-docker.io/memgraph/memgraph:3.13.2}"
STARTED=()

container_tool() {
  if [ -n "${CONTAINER_TOOL:-}" ]; then echo "$CONTAINER_TOOL"; return; fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then echo docker; return; fi
  if command -v podman >/dev/null 2>&1; then echo podman; return; fi
  echo "error: need docker (running) or podman for a throwaway Memgraph" >&2
  exit 1
}

cleanup() {
  for name in "${STARTED[@]:-}"; do
    [ -n "$name" ] && "$(container_tool)" rm -f "$name" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# start_memgraph <name> <host port>: a fresh, empty database for one suite.
start_memgraph() {
  local tool name="$1" port="$2"
  tool="$(container_tool)"
  "$tool" rm -f "$name" >/dev/null 2>&1 || true
  echo "==> Starting throwaway Memgraph '$name' on localhost:$port"
  "$tool" run -d --rm --name "$name" -p "$port:7687" "$MEMGRAPH_IMAGE" >/dev/null
  STARTED+=("$name")
  for _ in $(seq 1 60); do
    if (cd "$ROOT/backend" && uv run python -c "from neo4j import GraphDatabase; GraphDatabase.driver('bolt://localhost:$port').verify_connectivity()") >/dev/null 2>&1; then
      return
    fi
    sleep 1
  done
  echo "error: Memgraph did not answer on localhost:$port" >&2
  exit 1
}

run_unit() {
  echo "==> Backend unit tests with coverage"
  (cd "$ROOT/backend" && uv sync --locked --quiet && uv run pytest --cov)
  echo "==> Frontend type check and unit tests with coverage"
  (cd "$ROOT/frontend" && npm ci --no-audit --no-fund >/dev/null && npx tsc --noEmit && npm run test:coverage)
}

run_integration() {
  start_memgraph kladograph-test-integration 7688
  echo "==> Backend unit and integration tests with coverage"
  (cd "$ROOT/backend" && uv sync --locked --quiet &&
    INTEGRATION_MEMGRAPH_URI=bolt://localhost:7688 uv run pytest -m "integration or not integration" --cov --cov-fail-under=80)
}

run_e2e() {
  start_memgraph kladograph-test-e2e 7689
  echo "==> End-to-end tests"
  (cd "$ROOT/backend" && uv sync --locked --quiet)
  local status=0
  (cd "$ROOT/frontend" && npm ci --no-audit --no-fund >/dev/null && npx playwright install chromium >/dev/null &&
    npx tsc -p e2e --noEmit && E2E_MEMGRAPH_URI=bolt://localhost:7689 npm run test:e2e) || status=$?
  # Playwright's own hint is relative to frontend/; this one works from anywhere.
  if [ -f "$ROOT/frontend/playwright-report/index.html" ]; then
    echo "==> Report: (cd frontend && npm run test:e2e:report)"
  fi
  return "$status"
}

run_checks() {
  echo "==> Version fields, docs, and the version script's tests"
  (cd "$ROOT" && python3 -m unittest scripts/test_version.py && python3 scripts/version.py check &&
    python3 scripts/check_doc_style.py)
}

suites=("$@")
[ ${#suites[@]} -eq 0 ] && suites=(checks unit integration e2e)
for s in "${suites[@]}"; do
  case "$s" in
    unit) run_unit ;;
    integration) run_integration ;;
    e2e) run_e2e ;;
    checks) run_checks ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "error: unknown suite '$s' (unit, integration, e2e, checks)" >&2; exit 2 ;;
  esac
done
echo "==> All passed: ${suites[*]}"
