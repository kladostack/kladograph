"""Every route the API serves, hidden ones too, as (method, path)."""
from fastapi import FastAPI
from fastapi.routing import iter_route_contexts


def served_routes(app: FastAPI) -> set[tuple[str, str]]:
    return {(m, c.path) for c in iter_route_contexts(app.routes) for m in (c.methods or ())}
