# Kladograph backend

Python 3.11+, managed with [uv](https://docs.astral.sh/uv/). One codebase, two
entry points:

| Entry point | Command | Job |
|---|---|---|
| Collector | `python -m collector` | Reads AWS and writes the graph into Memgraph, every cycle |
| API | `uvicorn api.main:app` | Serves the graph and the collector status to the map |

```
backend/
  common/        settings, schema registry, Memgraph driver, settings storage
  collector/     the cycle, the graph writer, the scheduler; <provider>/ is one cloud
  api/           FastAPI read API
  scripts/       gen_fake_samples.py: fake sample data
  tests/         pytest, no Memgraph or AWS needed
```

| To | Read |
|---|---|
| Run it | [Local development](../doc/developer-guide/local-development.md) |
| Test it | [Testing](../doc/developer-guide/testing/README.md) |
| Learn how it works | [Collector](../doc/developer-guide/collector.md), [Graph schema](../doc/developer-guide/schema.md), [API](../doc/reference/api.md) |
| Change a setting | [Configuration](../doc/operator-manual/configuration.md) and [.env.example](.env.example) |
