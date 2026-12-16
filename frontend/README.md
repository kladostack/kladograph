# Kladograph frontend

The map is built with Vite, React 18, TypeScript, and Cytoscape.js. It reads
the API under `/api` and never talks to AWS or the database.

```
src/
  api.ts, types.ts   fetch, the live stream, and the JSON types
  App.tsx            data loading and wiring
  components/        the shell: toolbar, left menu, detail window, canvases, windows
  providers/<name>/  one cloud's view profile: element model, layout, icons, rules
  ipam/              address math
scripts/             the test runner
```

| To | Read |
|---|---|
| Run it | [Local development](../doc/developer-guide/local-development.md). Start the API on port 8000, then run `npm install && npm run dev` |
| Test it | [Testing](../doc/developer-guide/testing/README.md). Check a map change in a production build too |
| Learn how it works | [Frontend](../doc/developer-guide/frontend.md), [Layout](../doc/developer-guide/layout.md), [Lighting](../doc/developer-guide/lighting.md) |
