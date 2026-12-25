WebAssembly build of the [Bergamot](https://github.com/browsermt/bergamot-translator) machine translation engine, with TypeScript bindings. Runs in Node.js, browsers, and web workers.

The package ships exactly three things: the compiled `.wasm` binary, the Emscripten JS glue (ESM + CJS), and type declarations. Nothing else.

Bergamot is Mozilla's offline neural translation engine ([the one behind Firefox Translations](https://support.mozilla.org/en-US/kb/website-translation)), built on [Marian](https://marian-nmt.github.io/) and developed in the [Browser.mt project](https://browser.mt/). Translation runs on the user's device: no API keys, no rate limits, no data leaving the machine. The tradeoff is that you bring the model files yourself.

## Why this package

Getting Bergamot into your own project has meant one of three things:

- **Use the official [@browsermt/bergamot-translator](https://www.npmjs.com/package/@browsermt/bergamot-translator).** Last published in October 2022, no TypeScript declarations, and still around 78k downloads a month, mostly out of inertia.
- **Use a fork** ([@mkljczk/bergamot-translator](https://www.npmjs.com/package/@mkljczk/bergamot-translator), [@internetarchive/bergamot-translator](https://www.npmjs.com/package/@internetarchive/bergamot-translator)). Each patches the same C++-first worker glue for its own app.
- **Take a framework package** such as [@molecule/api-ai-translation-bergamot](https://www.npmjs.com/package/@molecule/api-ai-translation-bergamot), which welds the engine into a full stack. You inherit every opinion along with the engine.

The fourth option is to compile it yourself: set up Emscripten, patch a makefile, wait for a C++ build, and repeat when something upstream moves. That is days of work that has nothing to do with your product.

This package is the engine, built once and kept current, so you can skip all of that. There is no registry client, no storage layer, no translator classes. Download models from wherever you like, cache them however you like, and build your own API on top. [anylang](https://www.npmjs.com/package/anylang) is one such wrapper, with a ready-made translation API over Bergamot, free web translators, and LLMs. Yours can look different.

## Installation

```bash
npm install @anylang/bergamot-wasm
```

Node.js >= 18. ESM and CJS builds are published, and TypeScript declarations are included.

```ts
// ESM
import createBergamotModule from '@anylang/bergamot-wasm';

// CJS
const createBergamotModule = require('@anylang/bergamot-wasm');
```

The `.wasm` binary lives at a separate subpath, so each runtime or bundler can resolve it its own way:

- Node.js: `require.resolve('@anylang/bergamot-wasm/wasm')`
- Vite: `import wasmUrl from '@anylang/bergamot-wasm/wasm?url'`
- Webpack 5: `new URL('@anylang/bergamot-wasm/wasm', import.meta.url).href`

## The API

`createBergamotModule(config?)` instantiates the engine and returns a promise. Pass `wasmBinary` (bytes) directly, or wire your environment through `locateFile` / `instantiateWasm`. The resulting module exposes:

- `TranslationModel(configYaml, modelMemory, shortlistMemory, vocabs, qualityModel)`: a loaded model for one language direction. The config is a Marian YAML string; the examples below use a known-good one.
- `BlockingService({ cacheSize })`: `translate(model, input, options)` and `translateViaPivoting(modelA, modelB, input, options)`. Read results with `.get(i).getTranslatedText()`.
- `AlignedMemory(byteLength, alignment)`: a buffer inside WASM memory. Fill it with `getByteArrayView().set(bytes)`.
- `AlignedMemoryList`, `VectorString`, `VectorResponseOptions`: containers for vocab files, input texts, and response flags.
- `.delete()` on every object. WASM memory lives outside the JS heap, so free it explicitly.

A model for one direction is three to four files. Registry names vary slightly, but they map to the constructor like this:

| File | Constructor argument | Alignment |
| --- | --- | --- |
| `model*.bin` | `modelMemory` | 256 bytes |
| `lex*.bin` (shortlist) | `shortlistMemory` | 64 bytes |
| `vocab*.spm` | one entry of `vocabs` | 64 bytes |
| `qualityModel*.bin` (optional) | `qualityModel`, otherwise `null` | n/a |

## Example: Node.js, TypeScript

Downloads an English to Russian model (~21 MB, three files) and translates one phrase. Run it with `tsx` or any ESM TypeScript runner; it uses top-level `await`.

```ts
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import createBergamotModule from '@anylang/bergamot-wasm';

// Instantiate the engine. The binary ships inside the package.
const wasmPath = createRequire(import.meta.url).resolve('@anylang/bergamot-wasm/wasm');
const bergamot = await createBergamotModule({ wasmBinary: await readFile(wasmPath) });

// Download a file straight into aligned WASM memory.
const base = 'https://bergamot.s3.amazonaws.com/models/enru';
const load = async (file: string, alignment: number) => {
	const bytes = await fetch(`${base}/${file}`).then((r) => r.arrayBuffer());
	const memory = new bergamot.AlignedMemory(bytes.byteLength, alignment);
	memory.getByteArrayView().set(new Int8Array(bytes));
	return memory;
};

const [modelMemory, shortlistMemory, vocabMemory] = await Promise.all([
	load('model.enru.intgemm.alphas.bin', 256),
	load('lex.50.50.enru.s2t.bin', 64),
	load('vocab.enru.spm', 64),
]);

const vocabs = new bergamot.AlignedMemoryList();
vocabs.push_back(vocabMemory);

const config = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

const model = new bergamot.TranslationModel(config, modelMemory, shortlistMemory, vocabs, null);
const service = new bergamot.BlockingService({ cacheSize: 0 });

const input = new bergamot.VectorString();
input.push_back('Hello world');

// Every registered field must be present, even when disabled.
const options = new bergamot.VectorResponseOptions();
options.push_back({ alignment: false, html: false, qualityScores: false });

const response = service.translate(model, input, options);
console.log(response.get(0).getTranslatedText()); // -> Привет, мир!

// Free WASM memory.
for (const object of [response, input, options, service, model]) object.delete();
```

## Example: browser console

Paste it into the DevTools console of any page. Nothing to install: the engine comes from unpkg, the models from the public registry. Reload the page before running it again, since the console keeps previous declarations.

```js
const cdn = 'https://unpkg.com/@anylang/bergamot-wasm@latest/build/bergamot-translator-worker';
const createBergamotModule = (await import(`${cdn}.js`)).default;
const wasmBinary = await fetch(`${cdn}.wasm`).then((r) => r.arrayBuffer());
const bergamot = await createBergamotModule({ wasmBinary });

const base = 'https://bergamot.s3.amazonaws.com/models/enru';
const load = async (file, alignment) => {
	const bytes = await fetch(`${base}/${file}`).then((r) => r.arrayBuffer());
	const memory = new bergamot.AlignedMemory(bytes.byteLength, alignment);
	memory.getByteArrayView().set(new Int8Array(bytes));
	return memory;
};

const [modelMemory, shortlistMemory, vocabMemory] = await Promise.all([
	load('model.enru.intgemm.alphas.bin', 256),
	load('lex.50.50.enru.s2t.bin', 64),
	load('vocab.enru.spm', 64),
]);

const vocabs = new bergamot.AlignedMemoryList();
vocabs.push_back(vocabMemory);

const model = new bergamot.TranslationModel(
	`beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`,
	modelMemory,
	shortlistMemory,
	vocabs,
	null,
);

const service = new bergamot.BlockingService({ cacheSize: 0 });
const input = new bergamot.VectorString();
input.push_back('Hello world');
const options = new bergamot.VectorResponseOptions();
options.push_back({ alignment: false, html: false, qualityScores: false });

console.log(service.translate(model, input, options).get(0).getTranslatedText());
// -> Привет, мир!
```

This is a demo, so it skips `delete()`; in a real app free every object as the Node example does. `BlockingService.translate` is synchronous and CPU-bound, so in a UI run the engine inside a Web Worker, as anylang's `BergamotWebWorkerEngine` does.

If the browser blocks the cross-origin model fetch, download the three files once and serve them from your own origin.

## Used in production

- [anylang](https://www.npmjs.com/package/anylang): translation kit with free web APIs, LLM translators, a batching scheduler, and offline Bergamot support built on this package.
- [Linguist](https://github.com/translate-tools/linguist) ([linguister.io](https://linguister.io)): browser extension for translating web pages, selected text, and video subtitles. 130 languages, including fully offline translation with an embedded Bergamot engine.

## Build details

Compiled from [browsermt/bergamot-translator](https://github.com/browsermt/bergamot-translator) v0.4.5 at pinned revision `05a8778`, using [Emscripten](https://emscripten.org/) 3.1.8. The build recipe is in `docker/makefile`.

## Related links

Models:

- Legacy registry (absolute file URLs): https://bergamot.s3.amazonaws.com/models/index.json
- Mozilla production registry (anylang's default): https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json
- Model files repository: https://github.com/mozilla/firefox-translations-models

Engine and projects:

- Bergamot Translator: https://github.com/browsermt/bergamot-translator
- Browser.mt project: https://browser.mt/
- Marian NMT: https://marian-nmt.github.io/
- Firefox Translations (Bergamot in production): https://support.mozilla.org/en-US/kb/website-translation
- anylang: https://www.npmjs.com/package/anylang
- Linguist: https://github.com/translate-tools/linguist
- This package's source: https://github.com/translate-tools/core (`packages/bergamot-wasm`)

## License

MPL-2.0, matching upstream Bergamot.