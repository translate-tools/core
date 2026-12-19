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
  │     ├── BergamotEngine                 (in-process WASM: Node.js + Browser)
  │     └── [Planned] WorkerBergamotEngine (runs BergamotEngine inside a Web Worker)
  ├── router: IBergamotModelRouter
  │     └── BergamotModelRouter            (pure stateless direct + single-hop pivot routing)
  └── modelProvider: IBergamotModelProvider
        ├── RegistryBergamotModelProvider  (HTTP registry + binary downloads via Fetcher)
        ├── StorageBergamotModelProvider   (pure offline provider backed by storage only)
        └── CachedBergamotModelProvider    (read-through / write-through decorator)
              └── storage: IBergamotModelStorage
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

## 4. WASM Build & Emscripten 3.1.8 Constraints

Upstream `browsermt/bergamot-translator` (pinned at `05a87784973b6e1cc591f1f1a9a05c5873d9971e`, Emscripten `3.1.8`) has two important linker constraints:

1. **`-sDECLARE_ASM_MODULE_EXPORTS=0` must be preserved**:
   - Bergamot imports a custom `"wasm_gemm"` module with `int8_*` functions.
   - Removing `-sDECLARE_ASM_MODULE_EXPORTS=0` causes Emscripten 3.1.8 to enable internal `MINIFY_WASM_IMPORTS_AND_EXPORTS=1` (even at `-g2`), renaming `"wasm_gemm"` and `"env"` to `"a"` and breaking `wasm_gemm` linking.
   - Because `-sMODULARIZE=1` is incompatible with `-sDECLARE_ASM_MODULE_EXPORTS=0` in Emscripten 3.1.8, `makefile` instead:
     1. Patches `-sENVIRONMENT=web,worker` → `-sENVIRONMENT=web,worker,node`.
     2. Builds with `-DCMAKE_BUILD_TYPE=Release` (full `-O3`, unminified `wasm_gemm` imports).
     3. Wraps the generated `bergamot-translator-worker.js` in a UMD/CJS factory `createBergamotModule(Module) => Promise<Module>` (binding `this` to `Module` so `exportAsmFunctions` does not pollute `globalThis`).
2. **WASM GEMM Linking (`src/engine/wasmLoader.ts`)**:
   - Uses Emscripten's `Module.instantiateWasm` hook to pass `{ ...imports, wasm_gemm }` directly to `WebAssembly.instantiate`, supporting both native Firefox `WebAssembly.mozIntGemm` and the embedded fallback functions (`Module.asm[fallbackName]` / `Module['_' + fallbackName]`).
   - Loads `.wasm` bytes from `options.wasmBinary`, `options.wasmUrl`, Node `fs.readFile` (default in Node), or `fetch('./bergamot-translator-worker.wasm')` (default in Browser).
3. **Package Build (`gulpfile.js` & `.prettierignore`)**:
   - `gulpfile.js` copies `.wasm` files with `{ encoding: false }` (required for binary files in Gulp 5) into both `dist/esm` and `dist`.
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

## 6. Testing Strategy & Disk Cache

- Test helpers live in `src/translators/Bergamot/__tests__/testUtils.ts`:
  - `findBergamotTestCacheDir()`: walks up from `__dirname` to find the nearest `node_modules` directory and returns `<nearest>/node_modules/.cache/bergamot` (gitignored, lint-ignored, persists across runs).
  - `createCachedTestBergamotTranslator()`: composes `RegistryBergamotModelProvider` + `FileSystemModelStorage` + `CachedBergamotModelProvider` + `BergamotModelRouter` + `BergamotEngine`.
  - `createOfflineTestBergamotTranslator()`: composes `StorageBergamotModelProvider` + `FileSystemModelStorage` + `BergamotModelRouter` + `BergamotEngine` to test zero-network offline execution.
- Models are downloaded once on the first test run and loaded from disk on all subsequent runs.

---

## 7. Planned Roadmap / Next Steps

1. **Web Worker Engine Adapter (`WorkerBergamotEngine`)**: Implement `IBergamotEngine` backed by a browser Web Worker (`postMessage` RPC) running `BergamotEngine` inside the worker thread for non-blocking browser translation.
2. **Browser Persistence Adapter (`IndexedDBModelStorage`)**: Implement `IBergamotModelStorage` using IndexedDB for persistent model caching in browsers/extensions.
3. **Convenience Presets / Factory Wrappers**: Optional high-level helpers that compose sensible defaults on top of the explicit core classes.
4. **Extended Test Suite**: Pivoted translation tests, HTML mode tests, multi-model memory management (`freeTranslationModel`), and browser/worker integration tests.
5. **Registry Support Update**: Support relative-URL registries (e.g. Mozilla GCS registry) and optional SHA-256 checksum verification via `crypto.subtle.digest`.
