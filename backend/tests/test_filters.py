"""User-defined account filters: storage, validation, and isolation from the graph."""
from __future__ import annotations

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import common.account_filters as account_filters
from api.filters import FilterCategoryIn, FilterValue, delete_filter, list_filters, put_filter
from api.main import expand, get_graph
from common import memgraph


@pytest.fixture
def db(monkeypatch):
    """A tiny in-memory stand-in for the two Memgraph helpers."""
    store: dict[str, dict] = {}
    writes: list[tuple[str, dict]] = []

    def read(query: str, **params):
        if "AS taken" in query:
            hit = store.get(params["id"])
            return [{"taken": int(bool(hit and hit["provider"] != params["provider"]))}]
        if "AS nameKey" in query:
            return [
                {"id": c["id"], "provider": c["provider"], "name": c["name"], "nameKey": c.get("key"),
                 "isDefault": c.get("isDefault", False)}
                for c in sorted(store.values(), key=lambda c: (not c.get("isDefault", False), c["id"]))
            ]
        if "count(c)" in query:
            hit = store.get(params["id"])
            return [{"c": int(bool(hit and hit["provider"] == params["provider"]))}]
        rows = [
            {
                "id": c["id"],
                "name": c["name"],
                "values": c["values"],
                "isDefault": c.get("isDefault", False),
                "knownAccountIds": c.get("known"),
            }
            for c in store.values()
            if c["provider"] == params["provider"]
        ]
        return sorted(rows, key=lambda r: (not r["isDefault"], r["name"].lower()))

    def write(query: str, **params):
        writes.append((query, params))
        if query.startswith("MERGE (c:_FilterCategory"):
            keep = store.get(params["id"], {}).get("isDefault", False)
            store[params["id"]] = dict(params, isDefault=keep or "isDefault = true" in query)
        elif query.startswith("MATCH (c:_FilterCategory") and "SET c.isDefault = true" in query:
            store[params["id"]]["isDefault"] = True
        elif query.startswith("MATCH (c:_FilterCategory") and "c.nameKey = $key" in query:
            store[params["id"]].update(name=params["name"], key=params["key"])
        elif "DELETE c" in query:
            store.pop(params["id"], None)

    monkeypatch.setattr(account_filters.memgraph, "run_read", read)
    monkeypatch.setattr(account_filters.memgraph, "run_write", write)
    monkeypatch.setattr(account_filters.memgraph, "run_autocommit", lambda q, **_p: writes.append((q, {})))
    account_filters._defaults_checked.clear()
    account_filters._schema_ready.clear()
    yield store, writes
    account_filters._defaults_checked.clear()
    account_filters._schema_ready.clear()


def _body(name: str = "Function") -> FilterCategoryIn:
    return FilterCategoryIn(
        name=name,
        values=[FilterValue(id="v1", name="prod", accountIds=["111111111111", "111111111111"])],
    )


def test_put_then_list_round_trip(db) -> None:
    store, writes = db
    put_filter("c1", _body(), provider="aws")
    got = list_filters(provider="aws")
    assert [c.name for c in got] == ["Environment", "Function"]
    assert got[1].values[0].accountIds == ["111111111111"]
    assert store["c1"]["provider"] == "aws"
    assert [c.name for c in list_filters(provider="azure")] == ["Environment"]
    # Every write bumps the filters version, never the topology's.
    assert any("_Meta {id: 'filters'}" in q for q, _ in writes)
    assert not any("'topology'" in q for q, _ in writes)


def test_put_rejects_a_duplicate_category_name(db) -> None:
    put_filter("c1", _body(), provider="aws")
    with pytest.raises(HTTPException) as exc:
        put_filter("c2", _body("function"), provider="aws")
    assert exc.value.status_code == 409
    # Renaming the same category to itself is fine.
    put_filter("c1", _body("FUNCTION"), provider="aws")


def test_validation_rejects_bad_names_and_duplicate_values() -> None:
    with pytest.raises(ValidationError):
        FilterCategoryIn(name="   ", values=[])
    with pytest.raises(ValidationError):
        FilterCategoryIn(name="x" * 65, values=[])
    with pytest.raises(ValidationError):
        FilterCategoryIn(
            name="Env",
            values=[FilterValue(id="a", name="prod"), FilterValue(id="b", name="Prod")],
        )


def test_names_differing_only_in_case_or_spacing_are_the_same(db) -> None:
    put_filter("c1", _body("Cost  Centre"), provider="aws")
    assert list_filters(provider="aws")[1].name == "Cost Centre"
    with pytest.raises(HTTPException) as exc:
        put_filter("c2", _body(" cost centre "), provider="aws")
    assert exc.value.status_code == 409
    with pytest.raises(HTTPException):
        put_filter("c3", _body("environment"), provider="aws")
    with pytest.raises(ValidationError):
        FilterCategoryIn(name="Team", values=[FilterValue(id="a", name="Big  Team"), FilterValue(id="b", name="big team")])
    with pytest.raises(ValidationError):
        FilterCategoryIn(name="Team", values=[FilterValue(id="a", name=" UNTAGGED ")])


def test_concurrent_saves_of_one_new_name_keep_one(db, monkeypatch) -> None:
    import threading
    import time

    store, _ = db
    list_filters(provider="aws")
    real_read = account_filters.memgraph.run_read

    def slow_read(query: str, **params):
        time.sleep(0.02)
        return real_read(query, **params)

    monkeypatch.setattr(account_filters.memgraph, "run_read", slow_read)
    errors: list[int] = []

    def save(i: int) -> None:
        try:
            put_filter(f"c{i}", _body("Team"), provider="aws")
        except HTTPException as exc:
            errors.append(exc.value.status_code if hasattr(exc, "value") else exc.status_code)

    threads = [threading.Thread(target=save, args=(i,)) for i in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(c["name"] for c in store.values()) == ["Environment", "Team"]
    assert errors == [409] * 4


def test_old_duplicate_names_are_numbered_for_the_constraint(db) -> None:
    store, writes = db
    store["a"] = {"id": "a", "provider": "aws", "name": "Team", "values": []}
    store["b"] = {"id": "b", "provider": "aws", "name": "team", "values": []}
    names = sorted(c.name for c in list_filters(provider="aws"))
    assert names == ["Environment", "Team", "team 2"]
    assert any("ASSERT n.nameKey IS UNIQUE" in q for q, _ in writes)


def test_known_accounts_round_trip(db) -> None:
    put_filter("c1", _body(), provider="aws")
    assert list_filters(provider="aws")[1].knownAccountIds is None
    body = _body()
    body.knownAccountIds = ["222222222222", "111111111111", "222222222222"]
    put_filter("c1", FilterCategoryIn(**body.model_dump()), provider="aws")
    assert list_filters(provider="aws")[1].knownAccountIds == ["111111111111", "222222222222"]


def test_untagged_is_a_reserved_tag_name() -> None:
    with pytest.raises(ValidationError):
        FilterCategoryIn(name="Team", values=[FilterValue(id="a", name="Untagged")])


def test_tag_color_is_a_palette_key() -> None:
    assert FilterValue(id="a", name="prod", color="teal").color == "teal"
    assert FilterValue(id="a", name="prod").color is None
    with pytest.raises(ValidationError):
        FilterValue(id="a", name="prod", color="#ff0000")


def test_delete(db) -> None:
    put_filter("c1", _body(), provider="aws")
    assert delete_filter("c1", provider="aws").status_code == 204
    assert [c.name for c in list_filters(provider="aws")] == ["Environment"]
    with pytest.raises(HTTPException) as exc:
        delete_filter("c1", provider="aws")
    assert exc.value.status_code == 404


def test_default_environment_is_seeded_once(db) -> None:
    store, _ = db
    got = list_filters(provider="aws")
    assert [(c.name, c.isDefault) for c in got] == [("Environment", True)]
    assert [v.name for v in got[0].values] == ["development", "staging", "production"]
    # A tag removed by the user stays removed: the seed does not run again.
    env = got[0]
    put_filter(env.id, FilterCategoryIn(name=env.name, values=env.values[:2]), provider="aws")
    assert [v.name for v in list_filters(provider="aws")[0].values] == ["development", "staging"]
    assert store[env.id]["isDefault"] is True


def test_concurrent_first_reads_seed_one_default(db, monkeypatch) -> None:
    import threading
    import time

    store, writes = db
    real_read = account_filters.memgraph.run_read

    def slow_read(query: str, **params):
        # Every thread would see no default before any of them writes.
        time.sleep(0.02)
        return real_read(query, **params)

    monkeypatch.setattr(account_filters.memgraph, "run_read", slow_read)
    threads = [threading.Thread(target=list_filters, kwargs={"provider": "aws"}) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    seeds = [q for q, _ in writes if q.startswith("MERGE (c:_FilterCategory")]
    assert len(seeds) == 1
    assert any("CREATE CONSTRAINT ON (n:_FilterCategory)" in q for q, _ in writes)


def test_existing_environment_becomes_the_default_untouched(db) -> None:
    put_filter("mine", FilterCategoryIn(name="environment", values=[FilterValue(id="d", name="dev")]), provider="aws")
    got = list_filters(provider="aws")
    assert [(c.id, c.isDefault, [v.name for v in c.values]) for c in got] == [("mine", True, ["dev"])]


def test_default_category_cannot_be_deleted_or_renamed(db) -> None:
    env = list_filters(provider="aws")[0]
    with pytest.raises(HTTPException) as exc:
        delete_filter(env.id, provider="aws")
    assert exc.value.status_code == 409
    with pytest.raises(HTTPException) as exc:
        put_filter(env.id, FilterCategoryIn(name="Stage", values=env.values), provider="aws")
    assert exc.value.status_code == 409
    # Its tags are the user's: adding one is fine.
    more = [*env.values, FilterValue(id="qa", name="qa")]
    assert put_filter(env.id, FilterCategoryIn(name=env.name, values=more), provider="aws").isDefault


def test_graph_queries_exclude_filter_categories(monkeypatch) -> None:
    queries: list[str] = []

    def capture(query: str, **_params):
        queries.append(query)
        return [{"c": 1}] if "count(n)" in query else []

    monkeypatch.setattr("api.main.memgraph.run_read", capture)
    get_graph(provider="aws")
    expand("vpc-1", provider="aws")
    assert "NOT n:_FilterCategory" in queries[0]
    neighbours = next(q for q in queries if "(n)-[r]-(m)" in q)
    assert "NOT m:_FilterCategory" in neighbours


def test_bootstrap_creates_the_filter_constraint(monkeypatch) -> None:
    queries: list[str] = []
    monkeypatch.setattr(memgraph, "run_autocommit", lambda q, **_p: queries.append(q))
    monkeypatch.setattr(memgraph, "_unique_constraints", lambda: [])
    memgraph.bootstrap_schema()
    assert any("_FilterCategory" in q and "n.id IS UNIQUE" in q for q in queries)


def test_bootstrap_drops_constraints_of_removed_labels(monkeypatch) -> None:
    queries: list[str] = []
    monkeypatch.setattr(memgraph, "run_autocommit", lambda q, **_p: queries.append(q))
    monkeypatch.setattr(
        memgraph,
        "_unique_constraints",
        lambda: [("Vpc", "nodeId"), ("_FilterCategory", "id"), ("RemovedLabel", "nodeId")],
    )
    memgraph.bootstrap_schema()
    drops = [q for q in queries if q.startswith("DROP")]
    assert "DROP CONSTRAINT ON (n:RemovedLabel) ASSERT n.nodeId IS UNIQUE" in drops
    assert not any("n.nodeId" in q and "(n:Vpc)" in q for q in drops)
    assert not any("_FilterCategory" in q for q in drops)


def test_writes_live_under_the_settings_prefix() -> None:
    from api.main import app
    from tests.routes import served_routes

    routes = served_routes(app)
    assert ("GET", "/filters") in routes
    assert ("PUT", "/settings/filters/{category_id}") in routes
    assert ("DELETE", "/settings/filters/{category_id}") in routes
    assert ("GET", "/settings/access") in routes
    # No write is reachable outside /settings.
    assert not any(m in {"PUT", "POST", "PATCH", "DELETE"} and not p.startswith("/settings/") for m, p in routes)


def test_an_id_of_another_provider_is_never_taken_over(db) -> None:
    store, _ = db
    list_filters(provider="aws")
    default_id = next(iter(store))
    with pytest.raises(HTTPException) as err:
        put_filter(default_id, _body("Renamed"), provider="azure")
    assert err.value.status_code == 409
    assert store[default_id]["provider"] == "aws"
    assert store[default_id]["name"] == "Environment"


def test_the_write_itself_only_changes_its_own_providers_record(db) -> None:
    _, writes = db
    put_filter("c1", _body(), provider="aws")
    query = next(q for q, _p in writes if q.startswith("MERGE (c:_FilterCategory {id: $id})"))
    assert "WITH c WHERE c.provider IS NULL OR c.provider = $provider SET" in query


def test_settings_writes_off_refuses_every_settings_path(db, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    import api.main as main
    from common.config import get_settings
    from tests.routes import served_routes

    monkeypatch.setattr(get_settings(), "allow_settings_writes", False)
    client = TestClient(main.app)
    settings_paths = [path for _method, path in served_routes(main.app) if path.startswith("/settings/")]
    assert settings_paths
    assert client.get("/settings/access").status_code == 403
    assert client.put("/settings/filters/c1", json={"name": "Team"}).status_code == 403
    assert client.delete("/settings/ipam/pools/p1").status_code == 403
    put = client.put("/settings/ipam/reservations/r1", json={"cidr": "10.0.0.0/24", "purpose": "subnet"})
    assert put.status_code == 403
    assert not any(q.startswith("MERGE (c:_FilterCategory {id: $id})") for q, _p in db[1])
    # Reads stay open.
    assert client.get("/filters").status_code == 200
