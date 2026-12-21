# @anylang/bergamot-wasm

WebAssembly build of the Bergamot machine translation engine with modern TypeScript bindings. The package ships three things and nothing else: the compiled `.wasm` binary, Emscripten JS glue (ESM + CJS), and type declarations. It runs in Node.js, in browsers, and in web workers.

[Bergamot](https://github.com/browsermt/bergamot-translator) is Mozilla's offline neural machine translation engine, built on top of Marian. Translation happens on your device: no API keys, no rate limits, no data leaving your machine. The tradeoff is that you manage the engine and the model files yourself.

## Why this package

The official [@browsermt/bergamot-translator](https://www.npmjs.com/package/@browsermt/bergamot-translator) package was last published in October 2022, ships no TypeScript declarations, and still collects 78k downloads a month out of inertia. The forks that followed ([@mkljczk/bergamot-translator](https://www.npmjs.com/package/@mkljczk/bergamot-translator), [@internetarchive/bergamot-translator](https://www.npmjs.com/package/@internetarchive/bergamot-translator)) patch the same C++-first worker glue for their own apps, and [@molecule/api-ai-translation-bergamot](https://www.npmjs.com/package/@molecule/api-ai-translation-bergamot) welds the engine into a full framework stack. None of these scales with your product: you inherit every opinion along with the engine, and changing one part means forking the whole thing.

We took the opposite route. This package is a primitive: the engine binary, the glue, and the types. No registry client, no storage, no translator classes. Download models from wherever you like, keep them wherever you like, and build whatever API you need on top. [anylang](https://www.npmjs.com/package/anylang) is an example of such a wrapper, a higher-order library that gives you a beautiful ready-made translation API over Bergamot, free web translators, and LLMs.

We want to stop this hell. We publish the naked WASM engine with bindings for any platform, ready to use, and we keep it that way. You shouldn't have to fork a C++ build, patch a makefile, or dig an abandoned package out of the ground just to translate text on your own device. You won't have to do that anymore.

## Installation

```bash
npm install @anylang/bergamot-wasm
```

Node.js >= 18. Both ESM and CJS builds are published; TypeScript declarations are included.

```ts
// ESM
import createBergamotModule from '@anylang/bergamot-wasm';

// CJS
const createBergamotModule = require('@anylang/bergamot-wasm');
```

The `.wasm` binary lives at a separate subpath, so each runtime or bundler resolves it in its own way:

- Node.js: `require.resolve('@anylang/bergamot-wasm/wasm')`
- Vite: `import wasmUrl from '@anylang/bergamot-wasm/wasm?url'`
- Webpack 5: `new URL('@anylang/bergamot-wasm/wasm', import.meta.url).href`

## The API

`createBergamotModule(config?)` instantiates the engine and returns a promise. Pass `wasmBinary` (bytes) directly, or wire your environment through `locateFile` / `instantiateWasm`. The module object exposes:

- `TranslationModel(configYaml, modelMemory, shortlistMemory, vocabs, qualityModel)`: a loaded model for one language direction. The config is a Marian YAML string; the examples below use a known-good set.
- `BlockingService({ cacheSize })`: `translate(model, input, options)` and `translateViaPivoting(modelA, modelB, input, options)`. The response is read with `.get(i).getTranslatedText()`.
- `AlignedMemory(byteLength, alignment)`: a buffer inside WASM memory; fill it via `getByteArrayView().set(bytes)`.
- `AlignedMemoryList`, `VectorString`, `VectorResponseOptions`: containers for vocab files, input texts, and response flags.
- `.delete()` on every object. WASM memory lives outside the JS heap, so free it explicitly.

A model for one direction is three to four files. Registry names differ slightly, but the mapping to the constructor is:

- `model*.bin` -> `modelMemory` (256-byte alignment)
- `lex*.bin` (the shortlist) -> `shortlistMemory` (64-byte alignment)
- `vocab*.spm` -> one entry of the `vocabs` list (64-byte alignment)
- optional `qualityModel*.bin` -> `qualityModel`, otherwise `null`

## Example: Node.js, TypeScript

Downloads an English to Russian model (~21 MB in three files) and translates one phrase:

```ts
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import createBergamotModule from '@anylang/bergamot-wasm';

// 1. Instantiate the engine. The binary ships inside the package.
const wasmPath = createRequire(import.meta.url).resolve('@anylang/bergamot-wasm/wasm');
const bergamot = await createBergamotModule({
	wasmBinary: await readFile(wasmPath),
});

// 2. Download an English -> Russian model: three files, ~21 MB total.
const base = 'https://bergamot.s3.amazonaws.com/models/enru';
const grab = (file: string) => fetch(`${base}/${file}`).then((r) => r.arrayBuffer());

const [modelBytes, shortlistBytes, vocabBytes] = await Promise.all([
	grab('model.enru.intgemm.alphas.bin'),
	grab('lex.50.50.enru.s2t.bin'),
	grab('vocab.enru.spm'),
]);

// 3. Copy bytes into WASM memory. Model wants 256-byte alignment, the rest 64.
const mem = (bytes: ArrayBuffer, align: number) => {
	const m = new bergamot.AlignedMemory(bytes.byteLength, align);
	m.getByteArrayView().set(new Int8Array(bytes));
	return m;
};

const vocabs = new bergamot.AlignedMemoryList();
vocabs.push_back(mem(vocabBytes, 64));

// 4. Create the model. The config is a Marian YAML string.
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

const translationModel = new bergamot.TranslationModel(
	config,
	mem(modelBytes, 256),
	mem(shortlistBytes, 64),
	vocabs,
	null,
);

// 5. Translate. The options object must contain every registered field
//    (qualityScores can be off, but the key is required).
const service = new bergamot.BlockingService({ cacheSize: 0 });

const input = new bergamot.VectorString();
input.push_back('Hello world');

const options = new bergamot.VectorResponseOptions();
options.push_back({ alignment: false, html: false, qualityScores: false });

const response = service.translate(translationModel, input, options);
console.log(response.get(0).getTranslatedText()); // -> Привет, мир!

// 6. Free the WASM memory.
response.delete();
input.delete();
options.delete();
service.delete();
translationModel.delete();
```

Run it with `tsx` or any ESM TypeScript runner; the example uses top-level `await`.

## Example: browser console

Paste into the DevTools console of any page. Nothing to install: the engine comes from unpkg, the model files from the public registry. If you run the snippet more than once, reload the page first; the console keeps the previous declarations.

```js
const cdn = 'https://unpkg.com/@anylang/bergamot-wasm@0.0.2/build/bergamot-translator-worker';

// Engine from unpkg. The factory returns a promise, so await it.
const createBergamotModule = (await import(`${cdn}.js`)).default;
const wasmBinary = await fetch(`${cdn}.wasm`).then((r) => r.arrayBuffer());
const bergamot = await createBergamotModule({ wasmBinary });

// English -> Russian model: three files, ~21 MB.
const base = 'https://bergamot.s3.amazonaws.com/models/enru';
const grab = (file) => fetch(`${base}/${file}`).then((r) => r.arrayBuffer());
const [modelBytes, shortlistBytes, vocabBytes] = await Promise.all([
	grab('model.enru.intgemm.alphas.bin'),
	grab('lex.50.50.enru.s2t.bin'),
	grab('vocab.enru.spm'),
]);

// Copy bytes into WASM memory. Model wants 256-byte alignment, the rest 64.
const mem = (bytes, align) => {
	const m = new bergamot.AlignedMemory(bytes.byteLength, align);
	m.getByteArrayView().set(new Int8Array(bytes));
	return m;
};

const vocabs = new bergamot.AlignedMemoryList();
vocabs.push_back(mem(vocabBytes, 64));

const translationModel = new bergamot.TranslationModel(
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
	mem(modelBytes, 256),
	mem(shortlistBytes, 64),
	vocabs,
	null,
);

// Translate. The options object must contain every registered field
// (qualityScores can be off, but the key is required).
const service = new bergamot.BlockingService({ cacheSize: 0 });
const input = new bergamot.VectorString();
input.push_back('Hello world');
const options = new bergamot.VectorResponseOptions();
options.push_back({ alignment: false, html: false, qualityScores: false });

const response = service.translate(translationModel, input, options);
console.log(response.get(0).getTranslatedText());
// -> Привет, мир!
```

It is a console demo, so it skips `delete()` cleanup; in a real app free every object you create, as the Node example does. `BlockingService.translate` is synchronous and CPU-bound, so in a UI run the engine inside a Web Worker; that is what anylang's `WorkerBergamotEngine` does.

If the browser blocks the cross-origin model fetch, download the three files once and serve them from your own origin.

## Used in production

- [anylang](https://www.npmjs.com/package/anylang) - translation kit with free web APIs, LLM translators, a batching scheduler, and offline Bergamot support built on this package.
- [Linguist](https://github.com/translate-tools/linguist) ([linguister.io](https://linguister.io)) - browser extension for translating web pages, highlighted text, and video subtitles. 130 languages, including fully offline translation with an embedded Bergamot engine.

## Build your own translation API

There is no opinion in this package about where models come from, how they are cached, or what your public API looks like. The bindings give you the engine and nothing more, so the stack you build on top can be as thin or as rich as your product needs. anylang is one possible wrapper: a higher-order library with a ready-made API. Yours can be different.

The engine is compiled from browsermt/bergamot-translator v0.4.5 at pinned revision 05a8778 with Emscripten 3.1.8. The build recipe lives in `docker/makefile`.

## Related links

Models:

- Legacy registry (absolute file URLs): https://bergamot.s3.amazonaws.com/models/index.json
- Mozilla production registry (anylang's default): https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json
- Model files repository: https://github.com/mozilla/firefox-translations-models

Engine and projects:

- Bergamot Translator: https://github.com/browsermt/bergamot-translator
- anylang: https://www.npmjs.com/package/anylang
- Linguist: https://github.com/translate-tools/linguist
- This package's source repo: https://github.com/translate-tools/core (`packages/bergamot-wasm`)

## License

MPL-2.0, matching upstream Bergamot.
