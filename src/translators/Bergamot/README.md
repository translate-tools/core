# Bergamot translator

This directory contains the Bergamot WASM build assets and a cross-runtime wrapper for the `anylang` translator interface. Translation runs locally after downloading the required model files from the Bergamot model registry.

The generated `build/bergamot-translator-worker.js` and `build/bergamot-translator-worker.wasm` files are created by the build workflow. They are consumed as runtime assets and must be present before building the main package.

# Build

To build Bergamot run `make build`. This builds the WASM module and copies the generated JavaScript glue and `.wasm` file into `build/`.

To build only WASM module run `make buildWasm` and then `make exportWasm` to copy files to a `build` directory.
First build of WASM may take about 20 minutes.

The root package build copies the two generated runtime assets into both package output layouts. Applications do not need to copy them manually or configure their paths.

## Usage

```ts
import { BergamotTranslator } from 'anylang/translators';

const translator = new BergamotTranslator();
const translated = await translator.translate('Hello world', 'en', 'ru');
console.log(translated);
```

The same API works in Node.js and in a browser. Browser apps must serve the package's emitted asset files from the package-relative URLs; the package build includes them alongside the translator runtime. No worker is created in this first iteration, so translation runs on the calling thread.

Dependencies can be supplied for custom integrations:

```js
const translator = new BergamotTranslator({
  dependencies: {
    moduleLoader,
    modelPlatform,
    modelCache,
  },
});
```

Model files are cached in memory for the lifetime of the runtime. The first translation for a language direction downloads its model files.
