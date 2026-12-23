# Bergamot Translator — Architecture & Design Guide

This document captures the architectural decisions, entity contracts, workflows, WASM build constraints, and planned roadmap for the Bergamot translator in this package.

---

## 1. Core Design Principles

1. **Composability via Small Interfaces & Adapters**: Every concern (WASM execution, model sourcing, persistence, caching policy, language routing) sits behind a dedicated interface so implementations can be swapped or decorated freely.
2. **Explicit Dependency Injection with Sensible Defaults**: Every dependency is injectable through constructor options — nothing is hardcoded, and any part (`engine`, `modelProvider`, `router`, registry, `fetcher`, `storage`, `cacheDir`, …) can be swapped, decorated, or replaced freely. A dependency whose universal default is obvious is *optional*: omitting it selects that default (the aggregated Mozilla + Legacy registry view, `basicFetcher`, pivot language `'en'`, …). Defaults are fallbacks for *omitted* options only — an explicit value always wins, and defaults never restrict composition. A dependency whose correct value depends on context (e.g. *which* `engine` executes the WASM: in-process, browser worker, or node worker) stays **required**. One line: **injectable for everything, optional for the obvious, required for the contextual.**
3. **Isomorphic Core (Node.js + Browser)**: The core engine, router, provider, and translator work in both Node.js and browser environments. Environment-specific adapters (`FileSystemModelStorage`, `WorkerBergamotEngine` via the `Bergamot/browser` namespace, `NodeWorkerBergamotEngine` via the `Bergamot/node` namespace; future `IndexedDBModelStorage`) are separate opt-in modules.
4. **Offline-First Capability**: Checking whether a language pair can be translated (`canTranslate`) and performing translations (including pivoted routes) must work completely offline using locally persisted models.
5. **No Manual Edits to Generated WASM Glue**: The Emscripten build in `makefile` must be reproducible and idempotent so regenerating WASM artifacts never breaks TypeScript bindings.

---

## 2. Entities & Single Responsibilities

```
BergamotTranslator (implements BaseTranslator / TranslatorConstructor)
  ├── engine: IBergamotEngine
  │     ├── BergamotEngine                 (in-process WASM: Node.js + Browser main thread)
  │     ├── WorkerBergamotEngine           (Comlink Web Worker adapter — `Bergamot/browser` namespace)
  │     └── NodeWorkerBergamotEngine       (worker_threads + Comlink adapter — `Bergamot/node` namespace)
  ├── router: IBergamotModelRouter
  │     └── BergamotModelRouter            (pure stateless direct + single-hop pivot routing)
  └── modelProvider: IBergamotModelProvider
        ├── RegistryBergamotModelProvider  (HTTP registry + binary downloads via Fetcher)
        ├── StorageBergamotModelProvider   (pure offline provider backed by storage only)
        └── CachedBergamotModelProvider    (read-through / write-through decorator)
              └── storage: IBergamotModelStorage
                    ├── MemoryModelStorage           (isomorphic in-memory storage)
                    ├── FileSystemModelStorage       (Node.js disk storage)
                    └── [Planned] IndexedDBModelStorage (Browser IDB storage)
```

| Entity | Location | Responsibility | Explicitly Does NOT Know About |
|---|---|---|---|
| **`IBergamotEngine` / `BergamotEngine`** | `src/engine/` | Loads `.wasm`, manages WASM `BlockingService` & loaded `TranslationModel` instances, runs `translate` / `translateViaPivoting`, frees WASM memory (`dispose`). | HTTP, registries, routing, caching, disk/IDB. |
| **`IBergamotModelRouter` / `BergamotModelRouter`** | `src/model/BergamotModelRouter.ts` | Pure, synchronous `findRoute(availableModels, { from, to })` returning `[direct]`, `[from->pivot, pivot->to]`, or `null`. Never throws on missing routes. | I/O, HTTP, storage, WASM. |
| **`IBergamotModelProvider`** | `src/model/types.ts` | Supplies **direct models only**: `getAvailableModels()` and `getModel(direction)`. | Pivoting/routing, WASM. |
| **`RegistryBergamotModelProvider`** | `src/model/RegistryBergamotModelProvider.ts` | Fetches and `zod`-validates registry JSON and downloads model binaries over HTTP via `Fetcher` with in-flight deduplication. | Disk/IDB caching, routing. |
| **`IBergamotModelStorage`** | `src/model/types.ts` | Pure key-value persistence for **direct models**: `list()`, `has(dir)`, `get(dir)`, `set(dir, buffers)`, `delete(dir)`. | HTTP, registries, routes, caching policy. |
| **`FileSystemModelStorage`** | `src/model/storage/FileSystemModelStorage.ts` | Node.js storage adapter. Writes an immutable generation directory under `<cacheDir>/<from>-<to>/` and commits it by atomically replacing `meta.json` (a pointer to the generation). Uses dynamic `import('node:fs/promises')`. | HTTP, registries, routing. |
| **`StorageBergamotModelProvider`** | `src/model/StorageBergamotModelProvider.ts` | Pure offline `IBergamotModelProvider` reading exclusively from `IBergamotModelStorage`. Zero network calls. | HTTP, registries, routing. |
| **`CachedBergamotModelProvider`** | `src/model/CachedBergamotModelProvider.ts` | Decorator wrapping `(provider, storage)`. Serves `getModel` from `storage` on hit, fetches & persists on miss, deduplicates concurrent misses. On `getAvailableModels()`, merges stored + remote models and falls back to `storage.list()` if offline. | Routing, WASM, storage format details. |
| **`BergamotTranslator`** | `index.ts` | Implements `BaseTranslator`. Orchestrates `canTranslate()`, route lookup, lazy engine initialization, model loading into WASM, and `translate()` / `translateBatch()`. | How models are fetched/cached, or where WASM executes. |


---

## 3. Workflow & Error Ownership

### Translation Flow (`translate` / `translateBatch`)
1. `BergamotTranslator` calls `modelProvider.getAvailableModels()`.
2. `BergamotTranslator` calls `router.findRoute(availableModels, { from, to })`.
   - If `null`, **`BergamotTranslator` throws** (`No model route available to translate from '...' to '...'`) before initializing WASM or downloading anything.
3. `BergamotTranslator` lazily initializes `engine.initialize(engineOptions)` once (deduplicating concurrent calls).
4. For each direct model pair in the resolved route, if `engine.hasTranslationModel(pair)` is `false`, it calls `modelProvider.getModel(pair)` and `engine.loadTranslationModel(pair, buffers)` (deduplicating concurrent loads).
5. `BergamotTranslator` calls `engine.translate({ models: route, texts })` and returns translated strings.

### Offline Availability Check (`canTranslate(from, to)`)
- Calls `modelProvider.getAvailableModels()` and checks `router.findRoute(availableModels, { from, to }) !== null`.
- Because `IBergamotModelStorage.list()` enumerates all locally persisted direct models, `canTranslate()` works completely offline — including for pivoted pairs (e.g. `fr -> ru` returns `true` if `fr -> en` and `en -> ru` are stored locally, even if `fr -> ru` was never translated before).

### Exception Ownership
- **`BergamotModelRouter.findRoute()`**: Never throws on missing routes; returns `null`.
- **`BergamotTranslator.translate()` / `translateBatch()`**: Throws when no route exists or translation fails.
- **`IBergamotModelProvider.getModel()`**: Throws if a specific direct model does not exist or fails to load/download.
- **`CachedBergamotModelProvider`**: Logs warnings and degrades gracefully on storage read/write errors (matches `SchedulerWithCache` pattern in this repo).

### Worker Engine Failure Handling
- **`createComlinkWorkerEngine` factory**: shared transport lifecycle composed by both `WorkerBergamotEngine` and `NodeWorkerBergamotEngine` — validates the worker factory/result, listens to transport failures (`error`, `messageerror`, Node `exit`), rejects pending RPCs when the transport fails, enforces a configurable per-RPC `timeoutMs` (default 120_000; `0` disables), and disposes by cancelling pending calls and terminating the worker directly instead of awaiting a potentially hung remote `dispose()`.
- **Platform adapters** are thin `IBergamotEngine` delegates configured with spawn/endpoint/listener/terminate callbacks; the browser adapter additionally passes `transferBuffers` to the shared factory.

---

## 4. WASM Package & Build Configuration

The compiled Bergamot WASM binary and universal JS bindings (ESM + CJS + TypeScript declarations) live in the companion NPM package **`@anylang/bergamot-wasm`** (source recipe in `packages/bergamot-wasm/`):

1. **Static C++ GEMM Linking (`packages/bergamot-wasm/wasm-gemm-static.cpp`)**:
   - Defines the 7 `extern "C"` GEMM symbols (`int8PrepareA`, `int8PrepareB`, ...) and forwards them directly to `marian-dev`'s compiled WASM SIMD fallback functions (`int8PrepareAFallback`, etc.), eliminating external `wasm_gemm` imports and JS↔WASM boundary overhead.
2. **Native Dual ESM + CJS Emscripten Targets (`packages/bergamot-wasm/wasm-targets.cmake`)**:
   - Builds both native Emscripten ESM (`-sMODULARIZE=1 -sEXPORT_ES6=1 -sUSE_ES6_IMPORT_META=0`) and CJS (`-sMODULARIZE=1`) outputs with `-sENVIRONMENT=web,worker` (zero post-build JS patching).
   - Exposes `@anylang/bergamot-wasm` (module factory + types) and `@anylang/bergamot-wasm/wasm` (`.wasm` binary).
3. **Minimal WASM Loader (`src/engine/wasmLoader.ts`)**:
   - Imports `createBergamotModule` from `@anylang/bergamot-wasm`.
   - Loads `.wasm` bytes from `options.wasmBinary`, `options.wasmUrl`, Node `require.resolve('@anylang/bergamot-wasm/wasm')` / `createRequire(import.meta.url)`, or browser `fetch`, and calls `createBergamotModule({ wasmBinary })`.
4. **Package Build (`tsdown.config.mts`)**:
   - `tsdown` (`unbundle: true`, `dts: true`, `sourcemap: true`) compiles `src/` into `dist/` (CommonJS, `"type": "commonjs"`) and `dist/esm/` (ES Modules, `dist/esm/package.json` with `{"type": "module"}`), preserving all deep subpath import paths and automatically emitting `.js` extensions on relative ESM imports.

---

## 5. Model Registries

- **Current default** (`DEFAULT_BERGAMOT_REGISTRY_URL`):
  `https://bergamot.s3.amazonaws.com/models/index.json`
  File `name` entries are full URLs.
- **Newer Mozilla Bergamot Sandbox registry** (for future migration):
  `https://storage.googleapis.com/bergamot-models-sandbox/0.3.3/registry.json`
  File `name` entries are relative filenames resolved against `<baseUrl>/<pair>/<name>` and include extra metadata (`modelType: "prod" | "dev"`, `estimatedCompressedSize`).

---

## 6. Testing Strategy (Node.js + Real Browser)

- Tests live beside their target files and use suffixes to classify intent:
  - `*.test.ts`: behavior specifications.
  - `*.probes.test.ts`: adversarial invariant probes.
  - `*.stress.test.ts`: heavy repeated workloads and lifecycle stress.
  - `*.timeout.test.ts`: live-network timeout proof.
  - `*.failures.test.ts` / `*.failures.browser.test.ts`: worker/transport failure specs.
  - `*.browser.test.ts`: real-browser tests.
- `vitest.config.mts` loads `.env` (`HEADLESS_BROWSER`, `PLAYWRIGHT_BROWSER_PATH`) and configures two Vitest projects:
  - **`node`**: runs all `*.test.ts` except `*.browser.test.ts` in Node.js.
  - **`browser`**: runs all `*.browser.test.ts` in real Chromium via `@vitest/browser-playwright`.
- **Node test helpers** (`src/translators/Bergamot/__tests__/`):
  - `cache.ts`: `findBergamotTestCacheDir()` and `downloadModelsInCache()`.
  - `modelSources.ts`: cached/offline model provider and translator factories.
  - `wasmTracking.ts`: `createTrackedWasmModuleLoader()` and real buffer-byte accounting.
  - `nodeWorker.ts`: `createTestNodeWorker()`.
- **Browser tests** (`src/translators/Bergamot/bergamot.browser.test.ts`):
  - Uses `MemoryModelStorage` (completely independent of Node disk cache) to verify both main-thread `BergamotEngine` and lazy-spawned Comlink `WorkerBergamotEngine` in real Chromium.

---

## 7. Planned Roadmap / Next Steps

1. **Web Worker Engine Adapter (`WorkerBergamotEngine`)**: Implement `IBergamotEngine` backed by a browser Web Worker (`postMessage` RPC) running `BergamotEngine` inside the worker thread for non-blocking browser translation.
2. **Browser Persistence Adapter (`IndexedDBModelStorage`)**: Implement `IBergamotModelStorage` using IndexedDB for persistent model caching in browsers/extensions.
3. **Convenience Presets / Factory Wrappers**: Optional high-level helpers that compose sensible defaults on top of the explicit core classes.
4. **Extended Test Suite**: Pivoted translation tests, HTML mode tests, multi-model memory management (`freeTranslationModel`), and browser/worker integration tests.
5. **Registry Support Update**: Support relative-URL registries (e.g. Mozilla GCS registry) and optional SHA-256 checksum verification via `crypto.subtle.digest`.
