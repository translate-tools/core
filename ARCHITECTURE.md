# Architecture — anylang

A translator's kit: free-API translators (Google, DeepL, TartuNLP), LLM
translators, and Bergamot — local on-device translation via WASM. Published
as `anylang`; dual-tree build via tsdown (unbundled, `.d.ts`, sourcemaps):
`dist/` (CommonJS) and `dist/esm/` (ESM). Isomorphic core, Node.js >= 18.

## Layers

- `src/translators/` — the `BaseTranslator` contract plus implementations:
  contract helpers (`Translator`, `FallbackTranslator`, `FakeTranslator`),
  stable API translators (`GoogleTranslator`, `DeepLTranslator`,
  `TartuNLPTranslator`), LLM translators (`LLMTranslators`), and
  `Bergamot` — the local-WASM subsystem, documented in depth in
  [src/translators/Bergamot/ARCHITECTURE.md](src/translators/Bergamot/ARCHITECTURE.md).
- `src/utils/` — shared utilities (`fetcher`, …).
- `examples/smoke/` — clean-room smoke cases (5) that run the packed
  tarball inside Docker via `npm run test:package`.

## Cross-cutting principles

- **API design** — injectable for everything, optional for the obvious,
  required for the contextual. Required dependencies are positional
  constructor arguments; optional configuration lives in an options bag.
  Machine-readable copy: [.clinerules/general.md](.clinerules/general.md).
- **Barrel policy** — main barrels export the isomorphic, stable core only;
  platform-specific adapters live behind namespace barrels (e.g.
  `Bergamot/browser`, `Bergamot/node`). Removing something from a main
  barrel is a breaking change — flag it for release notes.

## Bergamot in one paragraph

WASM bytes resolve in order: `wasmBinary` -> `wasmUrl` (fetched; required
for bundler-hosted browsers) -> Node `createRequire` + `fs.readFile` ->
browser-relative `./bergamot-translator-worker.wasm`. Three execution modes:
in-process, browser worker (Comlink), Node worker (Comlink over
`worker_threads`). Details: Bergamot ARCHITECTURE.md §2 (entities), §4 (WASM).

## Verification

Definition of done (mirrors `.clinerules/general.md`):

1. `npm run lint` — `tsc --noEmit` + prettier check + eslint
   (`--max-warnings 0`).
2. `npx vitest run` — `node` project (`*.test.ts`) and `browser` project
   (`*.browser.test.ts`, real Chromium via Playwright).
3. `npm run build` — then check worker-chunk placement in `dist/` and
   `dist/esm/`.
4. `npm run test:package` — rebuilds, packs `dist/` into a tarball, runs
   publint, then the 5 Docker smoke cases (`examples/smoke/`).

## Roadmap (proposed — not yet implemented)

- **Worker-manager layer** — routing, pooling, model co-location, crash
  recovery over `WorkerBergamotEngine` instances; environment config
  (wasm sourcing) stamped onto each engine at construction so engines stay
  self-contained across restarts.
- **Construction-time engine config** — move WASM-sourcing options
  (`wasmUrl`, `wasmBinary`, `cacheSize`) out of the translator's
  `engineOptions` forwarding and onto engine constructors; the translator
  stops configuring engines.
- From the Bergamot roadmap: `IndexedDBModelStorage`, relative-URL
  registries + checksum verification, convenience presets.