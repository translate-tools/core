# Bergamot Translator — Architecture & Design Guide

This document captures the architectural decisions, entity contracts, workflows, WASM build constraints, and planned roadmap for the Bergamot translator in this package.

---

## 1. Core Design Principles

1. **Composability via Small Interfaces & Adapters**: Every concern (WASM execution, model sourcing, persistence, caching policy, language routing) sits behind a dedicated interface so implementations can be swapped or decorated freely.
2. **Explicit Dependency Injection (No Hidden Defaults)**: Core classes never instantiate dependencies in their constructors. Every required dependency (`engine`, `modelProvider`, `router`, `fetcher`, `storage`, `cacheDir`, etc.) is passed explicitly. Convenience wrappers with defaults can be layered on top later without complicating core logic.
3. **Isomorphic Core (Node.js + Browser)**: The core engine, router, provider, and translator work in both Node.js and browser environments. Environment-specific adapters (e.g. `FileSystemModelStorage`, future `IndexedDBModelStorage`, future `WorkerBergamotEngine`) are separate opt-in modules.
4. **Offline-First Capability**: Checking whether a language pair can be translated (`canTranslate`) and performing translations (including pivoted routes) must work completely offline using locally persisted models.
5. **No Manual Edits to Generated WASM Glue**: The Emscripten build in `makefile` must be reproducible and idempotent so regenerating WASM artifacts never breaks TypeScript bindings.

---

## 2. Entities & Single Responsibilities

```
BergamotTranslator (implements BaseTranslator / TranslatorConstructor)
  ├── engine: IBergamotEngine
  │     ├── BergamotEngine                 (in-process WASM: Node.js + Browser main thread)
  │     └── WorkerBergamotEngine           (Comlink Web Worker adapter with lazy worker spawning)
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
| **`FileSystemModelStorage`** | `src/model/storage/FileSystemModelStorage.ts` | Node.js storage adapter. Saves raw `.bin` files under `<cacheDir>/<from>-<to>/` and writes `meta.json` last for crash-safety. Uses dynamic `import('node:fs/promises')`. | HTTP, registries, routing. |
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

---

## 4. WASM Build & Emscripten Configuration

Upstream `browsermt/bergamot-translator` (pinned at `05a87784973b6e1cc591f1f1a9a05c5873d9971e`, Emscripten `3.1.8`) originally compiled with `-sENVIRONMENT=web,worker` and left the 7 `int8_*` GEMM symbols undefined so a post-build `sed` script could patch `createWasm()`.

To make the build sustainable with **zero post-build JS patching**:

1. **Static C++ GEMM Linking (`wasm-gemm-static.cpp`)**:
   - Defines the 7 `extern "C"` GEMM symbols (`int8PrepareA`, `int8PrepareB`, ...) and forwards them directly to `marian-dev`'s compiled WASM SIMD fallback functions (`int8PrepareAFallback`, etc.).
   - Added to the `bergamot-translator-worker` CMake target so `wasm-ld` resolves all GEMM calls statically inside WASM (zero external `wasm_gemm` imports and zero JS↔WASM boundary overhead).
2. **Official Modular Universal Build Flags (`makefile`)**:
   - `-sENVIRONMENT=web,worker` — omits Emscripten's Node-specific `fs`/`__dirname`/`process.on(...)` code (which breaks native Node ESM and adds global listeners); works in Node CJS & ESM as well because `wasmLoader.ts` supplies `wasmBinary` directly.
   - `-sMODULARIZE=1` + `-sEXPORT_ES6=1` + `-sUSE_ES6_IMPORT_META=0` + `-sEXPORT_NAME=createBergamotModule` — Emscripten natively generates a pure ESM factory (`export default createBergamotModule`) returning `Promise<Module>` without `import.meta.url`, so it runs natively in Chromium/Web Workers/Vite/Webpack and compiles cleanly to both ESM (`dist/esm/`) and CJS (`dist/`) via `tsdown`.
   - Removes `-sDECLARE_ASM_MODULE_EXPORTS=0` (incompatible with `MODULARIZE=1`, and no longer needed because there are no external `wasm_gemm` imports).
3. **Minimal WASM Loader (`src/engine/wasmLoader.ts`)**:
   - Simply loads `.wasm` bytes (from `options.wasmBinary`, `options.wasmUrl`, Node `fs.readFile`, or browser `fetch`) and calls `createBergamotModule({ wasmBinary })`.
4. **Package Build (`tsdown.config.mts`, `.prettierignore`)**:
   - `tsdown` (`unbundle: true`, `dts: true`, `sourcemap: true`) compiles `src/` into `dist/` (CommonJS, `"type": "commonjs"`) and `dist/esm/` (ES Modules, `dist/esm/package.json` with `{"type": "module"}`), preserving all deep subpath import paths and automatically emitting `.js` extensions on relative ESM imports.
   - Copies `.wasm` binaries and package metadata (`README.md`, `LICENSE`, `CHANGELOG.md`, cleaned `package.json`) into `dist/`.
   - `.prettierignore` excludes `src/translators/Bergamot/build` and `src/translators/Bergamot/bergamot-translator` so generated Emscripten artifacts are not linted/formatted.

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

- `vitest.config.mts` loads `.env` (`HEADLESS_BROWSER`, `PLAYWRIGHT_BROWSER_PATH`) and configures two Vitest projects:
  - **`node`**: runs all `*.test.ts` except `*.browser.test.ts` in Node.js.
  - **`browser`**: runs all `*.browser.test.ts` in real Chromium via `@vitest/browser-playwright`.
- **Node test helpers** (`src/translators/Bergamot/__tests__/testUtils.ts`):
  - `findBergamotTestCacheDir()`: locates nearest `node_modules/.cache/bergamot` for persistent disk caching across Node test runs.
  - `createCachedTestBergamotTranslator()` and `createOfflineTestBergamotTranslator()`.
- **Browser tests** (`src/translators/Bergamot/bergamot.browser.test.ts`):
  - Uses `MemoryModelStorage` (completely independent of Node disk cache) to verify both main-thread `BergamotEngine` and lazy-spawned Comlink `WorkerBergamotEngine` in real Chromium.

---

## 7. Planned Roadmap / Next Steps

1. **Web Worker Engine Adapter (`WorkerBergamotEngine`)**: Implement `IBergamotEngine` backed by a browser Web Worker (`postMessage` RPC) running `BergamotEngine` inside the worker thread for non-blocking browser translation.
2. **Browser Persistence Adapter (`IndexedDBModelStorage`)**: Implement `IBergamotModelStorage` using IndexedDB for persistent model caching in browsers/extensions.
3. **Convenience Presets / Factory Wrappers**: Optional high-level helpers that compose sensible defaults on top of the explicit core classes.
4. **Extended Test Suite**: Pivoted translation tests, HTML mode tests, multi-model memory management (`freeTranslationModel`), and browser/worker integration tests.
5. **Registry Support Update**: Support relative-URL registries (e.g. Mozilla GCS registry) and optional SHA-256 checksum verification via `crypto.subtle.digest`.
