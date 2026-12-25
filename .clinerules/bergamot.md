---
paths:
  - "src/translators/Bergamot/**"
  - "examples/smoke/**"
---

# Bergamot translator

- Three execution modes: in-process `BergamotEngine`, browser worker
  (`BergamotWebWorkerEngine`), Node worker (`BergamotNodeWorkerEngine`).
  Platform engines live in namespace barrels (`Bergamot/browser`,
  `Bergamot/node`); the main barrel holds only the isomorphic core.
- Public Bergamot symbols use `Bergamot<Qualifier><Kind>` /
  `IBergamot<Qualifier><Kind>`; source and test filenames match the primary
  class (cross-provider specs like `bergamot-registries.test.ts` and worker
  entries `bergamot.web-worker.ts` / `bergamot.node-worker.ts` excepted).
- Loaded-model residency is policy injected as `IBergamotModelResidencyManager`:
  the engine measures accounted buffer bytes and owns WASM handles; the manager
  owns the budget, eviction order, and usage history. Engine load/free APIs are
  batch-only (`loadTranslationModels` / `freeTranslationModels`); residency
  status stays off the engine/worker interface; tests assert live WASM
  allocation bytes and handle lifetimes, not process RSS. `maxLoadedModelBytes`
  rewrites the active residency policy to the built-in LRU on `initialize`,
  overriding an injected manager for that generation.
- Architecture decisions live in `src/translators/Bergamot/README.md`; the
  root `ARCHITECTURE.md` has the cross-package layer map. Read them before
  restructuring engine, worker, registry, or storage code.
- Node test trap: Node ignores `--import`/loader ESM flags for CJS-format
  worker entries. TS worker tests must spawn via
  `execArgv: ['--require', 'tsx/cjs']` (see `__tests__/nodeWorker.ts`);
  production stays flagless and spawns the compiled `.js` sibling via
  `import.meta.url`.
- The published browser worker entry is unbundled ESM with bare imports, so
  consumers' bundler config must build it as a worker (`?worker&url` or
  `new Worker(new URL(...))` in Vite); a raw `?url` asset copy of the entry
  cannot resolve its imports. Smoke case
  `07-bergamot-vite-custom-assets` mirrors the README custom-assets snippet.
- Routing, pooling, model co-location, and crash recovery are deferred to a
  future worker-manager layer; never add them to engine adapters
  (`WorkerPoolBergamotEngine` was deleted as over-engineered).
- Tests live beside target files and use suffixes to classify intent:
  `*.test.ts` specs, `*.probes.test.ts` adversarial invariants,
  `*.stress.test.ts` heavy repeated workloads, `*.timeout.test.ts`
  live-network timeout proof, `*.failures.test.ts` /
  `*.failures.browser.test.ts` worker failure specs, `*.browser.test.ts`
  browser project.
- Shared Node helpers live under `__tests__/` split by concern (`cache.ts`,
  `modelSources.ts`, `wasmTracking.ts`, `nodeWorker.ts`). Tests that use real
  models preload only their used directions once in a promise-returning
  file-level `beforeAll` via `downloadModelsInCache` (browser tests warm their
  shared provider instead). Keep download time out of per-test timeouts;
  retain timeouts only for non-download reasons (WASM boot/model loading,
  stress loops, live network checks).
- Area-specific durable rules append here, under the same criteria as the
  memory-maintenance section in `general.md`.