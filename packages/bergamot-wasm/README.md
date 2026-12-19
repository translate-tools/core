# @anylang/bergamot-wasm

Pre-compiled WebAssembly binary and universal JavaScript bindings (ESM + CJS + TypeScript declarations) for the [Bergamot Translator](https://github.com/browsermt/bergamot-translator) machine translation engine.

## Installation

```bash
npm install @anylang/bergamot-wasm
```

## Usage

### Importing the module factory & WASM binary

```ts
import createBergamotModule from '@anylang/bergamot-wasm';
```

- **ESM**: `import createBergamotModule from '@anylang/bergamot-wasm'`
- **CJS**: `const createBergamotModule = require('@anylang/bergamot-wasm')`
- **WASM binary path**:
  - Node.js: `require.resolve('@anylang/bergamot-wasm/wasm')` or `import.meta.resolve('@anylang/bergamot-wasm/wasm')`
  - Vite: `import wasmUrl from '@anylang/bergamot-wasm/wasm?url'`
  - Bundlers (Vite / Webpack 5): `new URL('@anylang/bergamot-wasm/wasm', import.meta.url).href`

Pass the loaded `.wasm` bytes via `wasmBinary`:

```ts
const module = await createBergamotModule({ wasmBinary });
const service = new module.BlockingService({ cacheSize: 0 });
```

## Building from Source

First build compiles `bergamot-translator` and `marian-dev` via Emscripten 3.1.8 (~15–20 minutes). Subsequent link steps take a few seconds.

```bash
make build
```

This populates `build/` with:
- `bergamot-translator-worker.wasm`
- `bergamot-translator-worker.js` (ESM)
- `bergamot-translator-worker.cjs` (CJS)
- `bergamot-translator-worker.d.ts` & `bergamot-translator-worker.d.cts`

## Validation & Publishing

```bash
npx --yes publint .
npm pack --dry-run
npm publish --access public
```

## License

Mozilla Public License 2.0 (MPL-2.0), matching upstream [browsermt/bergamot-translator](https://github.com/browsermt/bergamot-translator).
