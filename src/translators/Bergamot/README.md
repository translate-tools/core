# Bergamot translator

Local machine translation powered by [Bergamot](https://github.com/browsermt/bergamot-translator) WASM: translates text without calling an external translation service, using models loaded from a registry or local cache.

## Boundaries

- `BergamotTranslator` implements the public translator contract and orchestrates model lookup, lazy engine start, model loading, and translation.
- `IBergamotEngine` owns WASM execution; in-process, browser-worker, and Node-worker runtimes share this interface.
- `IBergamotModelRouter` is pure routing: a direct route or one pivot hop.
- `IBergamotModelProvider` supplies direct models; registry, cached, and offline providers differ only in sourcing.
- `IBergamotModelStorage` persists direct model buffers; filesystem, IndexedDB, and memory adapters are swappable.
- Language availability and input size are capabilities of the active model provider and engine; query `getAvailableLanguages()` and rely on engine segmentation rather than fixed language lists or character caps.

## Decisions

### Isomorphic core, platform adapters behind namespace barrels

WASM execution, routing, provider composition, and translation stay environment-neutral. Node filesystem storage, browser IndexedDB storage, and the two worker runtimes are opt-in imports through `Bergamot/node` and `Bergamot/browser`, so browser bundles never pull Node built-ins and Node consumers do not see DOM worker types. Environment preset classes (`BergamotNodeTranslator`, `BergamotBrowserTranslator`) live only in those namespace modules and compose the core translator with worker and persistence defaults: Node persists models on disk, browser defaults to in-memory storage and accepts persistent adapters such as `BergamotIndexedDBModelStorage` through the `modelStorage` option. Browser defaults resolve the packaged worker and WASM asset through static `new URL(..., import.meta.url)` expressions, so standard bundlers emit both assets without manual imports; explicit `worker`/`wasmUrl` options remain for non-standard setups.

### Loaded-model residency is a byte-budget policy

The engine owns WASM generations and model handles; `IBergamotModelResidencyManager` owns the byte budget, eviction ordering, and usage history. A load reports accounted bytes (model, shortlist, vocabs, quality buffers); the engine asks `planAdmission` first, frees victims and replaced same-direction copies before allocating, then reports loaded/freed/used events. Capacity failures (`BergamotModelCapacityError`) leave every resident untouched. `BergamotLruModelResidencyManager` is the default policy — omitting `limitBytes` means unlimited — and `maxLoadedModelBytes` rewrites the active residency policy to that built-in LRU on `initialize` (overriding an injected `modelResidency` for that generation), including over worker `engineOptions`. Engines expose batch-only `loadTranslationModels` / `freeTranslationModels`; residency status is a manager concern and is not exposed on the engine or worker interface. The translator protects all route legs via `protectedDirections` and retries a bounded number of times when a concurrent eviction makes `translate` reject with `BergamotModelNotLoadedError`. Resource tests assert live WASM allocation bytes and handle lifetimes, never process RSS, because WASM linear memory never shrinks.

### Sourcing, routing, caching, and persistence are separate concerns

Routing only inspects available directions and never performs I/O. Providers supply direct models only; offline availability comes from persisting those direct models and composing offline or cached providers around storage. This keeps pivot support language-agnostic and makes offline availability checks work without special-case network code. Browser storage (`BergamotIndexedDBModelStorage`) stores each direction as one atomic record keyed by `[from, to]`; `list` reads only keys, and reads validate records before returning buffers.

### Own WASM generations explicitly

An engine generation (WASM module, service, loaded models) is disposable state. Re-initializing replaces the previous generation and releases its native handles; worker adapters terminate their transport instead of waiting on a dead or unresponsive worker. Worker RPC lives behind one shared transport factory; platform adapters supply only spawn/endpoint/failure-listener/terminate hooks. Transport errors, unexpected exits, invalid factories, and timeouts surface as rejected promises rather than hanging awaits; normal worker-side operation errors reject the call without killing a healthy worker.

### The WASM package owns the binary and build recipe

[`@anylang/bergamot-wasm`](https://www.npmjs.com/package/@anylang/bergamot-wasm) owns the compiled binary, JS bindings, and reproducible build recipe ([source](../../../packages/bergamot-wasm/README.md)). The translator resolves bytes from explicit options or environment defaults and never patches generated glue; build details stay in that package.

### Registries are adapters over external schemas

Registry providers normalize external model metadata into direct model entries; aggregation order and optional integrity verification are policy above them. Adding or changing a registry should not affect the engine, router, or storage contracts.

### Tests are executable decisions

Tests live beside their targets and are classified by suffix (specs, probes, stress, failures, timeout proof, browser). Real-model tests preload only the directions they use once per file, and resource guarantees assert real WASM allocation and handle lifetimes instead of host RSS. Detailed test conventions live in [`.clinerules/bergamot.md`](../../../.clinerules/bergamot.md).

## Deferred

- Worker-manager layer: routing, pooling, model co-location, and crash recovery across worker engines.
