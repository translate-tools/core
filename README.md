[![](https://img.shields.io/npm/v/anylang.svg)](https://www.npmjs.com/package/anylang) ![](https://img.shields.io/npm/l/anylang) [![](https://img.shields.io/github/contributors/translate-tools/core)](https://github.com/translate-tools/core/graphs/contributors) [![CodeQL](https://github.com/translate-tools/core/actions/workflows/codeql.yml/badge.svg?branch=master&event=push)](https://github.com/translate-tools/core/actions/workflows/codeql.yml?branch=master&event=push)

**AnyLang** is a kit for building your own translation system. Online APIs, LLMs or fully local models, all behind one interface.

- **[Translators](#translators)**: free services, paid APIs, LLMs and on-device [Bergamot](#local-translation-with-bergamot)
- **[Schedulers](#scheduling)**: batch many calls into fewer requests, with priorities and caching
- **[Text-to-speech](#text-to-speech)**, **[language utils](#languages)** and processing tools like text multiplexing

Part of the [TranslateTools project](https://github.com/translate-tools).

[![](https://primebits.org/badges/built-by.svg)](https://primebits.org)

# Quick start

```sh
npm install anylang
```

```ts
import { GoogleTranslator } from 'anylang/translators';

const translator = new GoogleTranslator();

console.log(await translator.translate('Hello world', 'en', 'de')); // "Hallo Welt"
console.log(await translator.translateBatch(['I am Anthony', 'How are you?'], 'en', 'de'));
// ["Ich bin Anthony", "Wie sind Sie?"]
```

[Live demo on StackBlitz](https://stackblitz.com/edit/stackblitz-starters-2kwuu5kt?file=index.js)

**ESM and CJS** are both provided. For the ES module build, add `/esm` after the package name: `anylang/esm/translators`. Plain Node.js ESM (no bundler) also needs the full file path, such as `anylang/esm/translators/index.js`.

Upgrading a major version? See the [migration guides](https://github.com/translate-tools/core/tree/master/docs/migrations).

# Local translation with Bergamot

**You have better things to do than compile Bergamot.** Doing it yourself means setting up [Emscripten](https://emscripten.org/), patching makefiles, waiting for a C++ build, and doing it again when upstream moves.

We ship it prebuilt as [`@anylang/bergamot-wasm`](https://www.npmjs.com/package/@anylang/bergamot-wasm), and AnyLang wires up the worker and models for you. Install, import, translate.

[Bergamot](https://github.com/browsermt/bergamot-translator) is the engine behind [Firefox Translations](https://support.mozilla.org/en-US/kb/website-translation). Text is translated on your device: no API keys, no rate limits, nothing sent to a translation service. Models are downloaded on first use.

### Browser

Use it as the entry module of any app built with a standard bundler, such as [Vite](https://vite.dev/):

```ts
import { BergamotBrowserTranslator } from 'anylang/esm/translators/Bergamot/browser';

const translator = new BergamotBrowserTranslator();
try {
	document.body.textContent = await translator.translate('Hello world', 'en', 'ru');
} finally {
	// Don't forget to free a WASM memory after use
	await translator.dispose();
}
```

It runs in a Web Worker, and the bundler picks up the worker and WASM file automatically. For custom setups, pass the worker and the WASM file yourself, for example with [Vite](https://vite.dev/) query suffixes (`?worker&url` bundles the worker entry, `?url` resolves the WASM asset):

```ts
import wasmUrl from '@anylang/bergamot-wasm/wasm?url';
import workerUrl from 'anylang/esm/translators/Bergamot/engine/worker/bergamot.web-worker.js?worker&url';

const translator = new BergamotBrowserTranslator({
	worker: new Worker(workerUrl, { type: 'module' }),
	wasmUrl,
});
```

If you import `@anylang/bergamot-wasm/wasm?url` directly, install
`@anylang/bergamot-wasm` as a direct dependency. With pnpm, installing only
`anylang` does not make this import available to your application.

```sh
pnpm add @anylang/bergamot-wasm
```

Models are cached in memory by default; to persist them across page reloads and work offline, pass an IndexedDB storage with a database name:

```ts
import {
	BergamotBrowserTranslator,
	BergamotIndexedDBModelStorage,
} from 'anylang/esm/translators/Bergamot/browser';

const translator = new BergamotBrowserTranslator({
	modelStorage: new BergamotIndexedDBModelStorage('bergamot-data'),
});
```

Offline use also requires the application to make the worker and WASM assets available offline, not only the models. The default preset resolves both through `new URL(..., import.meta.url)`, so a standard bundler emits them with your app; with the custom setup above, serve the files you pass as `worker` and `wasmUrl` from your own cache.

### Node.js

```js
import { BergamotNodeTranslator } from 'anylang/translators/Bergamot/node.js';

const translator = new BergamotNodeTranslator();
try {
	console.log(await translator.translate('Hello world', 'en', 'ru'));
} finally {
	// Don't forget to free a WASM memory after use
	await translator.dispose();
}
```

It runs in a worker thread and caches models on disk for offline use, in `~/.cache/anylang/bergamot` (or under `XDG_CACHE_HOME`). Override with `cacheDir`.

Curious how the binary is made? The [build recipe is open](https://github.com/translate-tools/core/tree/master/packages/bergamot-wasm).

# Translators

Every translator has two methods:

- `translate` for a single text
- `translateBatch` for several texts in one request. Some services use the shared context to translate better.

Languages are [ISO 639-1 codes](https://en.wikipedia.org/wiki/ISO_639-1) like `en`, `es`, `ja`. For other formats, such as [ISO 639-2](https://en.wikipedia.org/wiki/ISO_639-2), wrap `Translator` in your own adapter.

## Free

- `GoogleTranslator`, `GoogleTranslatorTokenFree`: the free Google Translate API, two implementations
- `TartuNLPTranslator`: good quality, strict rate limits. Uses [TartuNLP's translation API](https://github.com/TartuNLP/translation-api) ([API docs](https://api.tartunlp.ai/translation/docs), [demo](https://translate.ut.ee/))

## With an API key

```ts
import { ChatGPTLLMTranslator, DeepLTranslator } from 'anylang/translators';

const chatGPT = new ChatGPTLLMTranslator({
	apiKey: 'YOUR_OPENAI_KEY',
	// Optional, these are the defaults
	baseUrl: 'https://api.openai.com/v1',
	model: 'gpt-4o-mini',
});

const chatGPTCompatible = new ChatGPTLLMTranslator({
	apiKey: 'YOUR_OPENAI_KEY',
	baseUrl: 'https://openrouter.ai/api/v1',
	model: 'qwen/qwen4-35b-a3b',
});

const deepL = new DeepLTranslator({ apiKey: 'YOUR_DEEPL_KEY' }); // https://www.deepl.com/translator
```

`GeminiLLMTranslator` is available too. To build your own LLM translator, combine the primitives in [`LLMTranslators`](https://github.com/translate-tools/core/tree/master/src/translators/LLMTranslators).

## Unstable

These live in [`unstable`](https://github.com/translate-tools/core/tree/master/src/translators/unstable) because of strict rate limits or other problems. They are not meant for heavy use and **may be removed at any time**.

- `DuckDuckGoLLMTranslator`: OpenAI models through [Duck.ai](https://duck.ai), strict rate limits
- `LingvaTranslate`: public [LingvaTranslate](https://github.com/thedaviddelta/lingva-translate) instances, a Google Translate proxy
- `YandexTranslator`: the free [Yandex Translate](https://translate.yandex.ru) API. Its bot protection may block you until you pass a captcha or change IP. Import from `anylang/translators/unstable/YandexTranslator`
- `ReversoTranslator`: the free [Reverso](https://www.reverso.net/text-translation) API
- `LibreTranslateTranslator`: any [LibreTranslate](https://github.com/LibreTranslate/LibreTranslate) instance ([public list](https://github.com/LibreTranslate/LibreTranslate#mirrors))

```ts
import { LibreTranslateTranslator } from 'anylang/translators/unstable';

const translator = new LibreTranslateTranslator({
	// Default: https://translate.terraprint.co/translate
	// Public: https://translate.argosopentech.com/translate
	// Self-hosted: http://localhost:9077/translate
	apiHost: 'https://libretranslate.com/translate',
	apiKey: 'YOUR_KEY', // only for instances that require it
});
```

## Fallback

APIs go down. A fallback translator uses the first service in your list, and when it throws, moves on to the next one that supports the requested languages.

```js
import { createFallbackTranslator, GoogleTranslator, GoogleTranslatorTokenFree } from 'anylang/translators';
import { YandexTranslator } from 'anylang/translators/unstable/YandexTranslator';

const FallbackTranslator = createFallbackTranslator(
	[YandexTranslator, GoogleTranslator, GoogleTranslatorTokenFree].map((Translator) => ({
		translator: new Translator(),
		languages: new Set(Translator.getSupportedLanguages()),
		languageDetection: Translator.isSupportedAutoFrom(),
	})),
);

const translator = new FallbackTranslator({
	onTranslatorError: (error, failed) => console.warn(error, failed), // optional
});

console.log(await translator.translate('Universe is a deep space', 'en', 'ja'));
```

## Fake

`FakeTranslator` returns your strings with a prefix. Use it in tests.

## Node.js headers

In Node.js, **set a `User-Agent`**. Without it, most web translators misbehave.

```ts
import { GoogleTranslator } from 'anylang/translators';

const translator = new GoogleTranslator({
	headers: {
		'User-Agent':
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.81 Safari/537.36',
	},
});
```

## Custom fetcher

Pass `fetcher` to add a proxy, retries or caching, or to swap the transport for Axios, Got or [postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage).

Some APIs are blocked in browsers by CORS or CSP, and a [CORS proxy](https://rapidapi.com/guides/cors-proxy-apis) can help. Remember that its owner can read your requests.

```ts
import { GoogleTranslator } from 'anylang/translators';
import { basicFetcher } from 'anylang/utils';

const translator = new GoogleTranslator({
	fetcher: (url, options) => basicFetcher('https://corsproxy.io/?' + url, options),
});
```

# Scheduling

Call `translate` as often as you like. The scheduler collects the calls, batches them and helps you stay under rate limits.

```ts
import { GoogleTranslator } from 'anylang/translators';
import { Scheduler } from 'anylang/scheduling/Scheduler';

const scheduler = new Scheduler(new GoogleTranslator(), { translatePoolDelay: 100 });

// Sent 100ms after the batch was last updated. Equal priorities are batched together
scheduler.translate('Some text', 'en', 'de', { priority: 1 });
scheduler.translate('More text', 'en', 'de', { priority: 1 });

// Higher priority goes first
scheduler.translate('Urgent text', 'en', 'de', { priority: 10 });
```

## Caching

Wrap a scheduler in `SchedulerWithCache` and provide any `ICache` storage:

```ts
import { GoogleTranslator } from 'anylang/translators';
import { Scheduler } from 'anylang/scheduling/Scheduler';
import { SchedulerWithCache } from 'anylang/scheduling/SchedulerWithCache';
import { ICache } from 'anylang/utils';

const memory = new Map<string, string>();
const cache: ICache = {
	get: async (text, from, to) => memory.get([text, from, to].join()) ?? null,
	set: async (text, translation, from, to) => {
		memory.set([text, from, to].join(), translation);
	},
	clear: async () => memory.clear(),
};

const scheduler = new SchedulerWithCache(new Scheduler(new GoogleTranslator()), cache);
console.log(await scheduler.translate('Some text', 'en', 'de'));
```

## Scheduler API

Implement `IScheduler` to write your own.

```ts
interface IScheduler {
	translate(text: string, from: string, to: string, options?: ISchedulerTranslateOptions): Promise<string>;

	/**
	 * Abort all requests with this context. Delayed requests are rejected immediately,
	 * in-flight requests that fail are not retried
	 */
	abort(context: string): Promise<void>;
}

interface ISchedulerTranslateOptions {
	/** Identifier to group requests */
	context?: string;
	/** The greater, the sooner */
	priority?: number;
	/** Translate directly if possible */
	directTranslate?: boolean;
}

// new Scheduler(translator, config?)
interface SchedulerConfig {
	/** Retry attempts */
	translateRetryAttemptLimit?: number;
	/** Use direct translation for rejected requests */
	isAllowDirectTranslateBadChunks?: boolean;
	/** Text length for direct translation. null disables */
	directTranslateLength?: number | null;
	/** How long to collect a batch. Longer means more requests per batch */
	translatePoolDelay?: number;
	/** Queue a batch immediately at this size. null disables */
	chunkSizeForInstantTranslate?: number | null;
	/**
	 * Pause between task batches, off by default. Lets the queue fill up, so that
	 * a low priority text that arrived first does not jump ahead of a high priority one.
	 * Keep it small (10-50ms)
	 */
	taskBatchHandleDelay?: number | null;
}
```

# Text to speech

TTS modules turn text into an audio buffer.

```ts
import { GoogleTTS } from 'anylang/tts/GoogleTTS';

const { buffer, type } = await new GoogleTTS().getAudioBuffer('Some demo text to speak', 'en');
new Audio(URL.createObjectURL(new Blob([buffer], { type }))).play();
```

- `GoogleTTS`: the free API of [translate.google.com](https://translate.google.com)
- `LingvaTTS`: the [LingvaTranslate](https://github.com/thedaviddelta/lingva-translate) API. Set `apiHost` to any [instance](https://github.com/thedaviddelta/lingva-translate#instances), default is `https://translate.plausibility.cloud`

```ts
interface TTSProviderProps {
	getAudioBuffer(
		text: string,
		language: string,
		options?: Record<string, string>,
	): Promise<{ type: string; buffer: ArrayBuffer }>; // MIME type and audio bytes
}

// Constructor with a static getSupportedLanguages(): string[]
type TTSProvider = TTSProviderStaticProps & { new (...args: any[]): TTSProviderProps };
```

# Languages

Helpers from `anylang/languages` for [ISO 639-1](https://en.wikipedia.org/wiki/ISO_639-1) and [ISO 639-2](https://en.wikipedia.org/wiki/ISO_639-2) codes:

- `isLanguageCodeISO639v1(code: string): boolean`
- `isLanguageCodeISO639v2(code: string): boolean`
- `getLanguageCodesISO639(set: 'v1' | 'v2'): string[]`

# Translator API

Interfaces are defined in [`translators/Translator`](https://github.com/translate-tools/core/blob/master/src/translators/Translator.ts). A `TranslatorConstructor` has the static members and creates instances:

```ts
interface TranslatorInstanceMembers {
	translate(text: string, langFrom: string, langTo: string): Promise<string>;
	/** Same length as the input, untranslated texts are null */
	translateBatch(text: string[], langFrom: string, langTo: string): Promise<Array<string | null>>;
	/**
	 * Number of characters over the limit, counted after encoding.
	 * A batch may be encoded as `<id1>Text 1</id1><id2>Text 2</id2>`
	 */
	checkLimitExceeding(text: string | string[]): number;
	/** Is this direction supported */
	checkDirection?: (langFrom: string, langTo: string) => boolean;
	/** Max length of a text, or total length of a batch */
	getLengthLimit(): number;
	/** Required delay between requests */
	getRequestsTimeout: () => number;
}

interface TranslatorStaticMembers {
	/** Display name */
	readonly translatorName: string;
	isRequiredKey(): boolean;
	/** Does langFrom accept `auto` */
	isSupportedAutoFrom(): boolean;
	/** ISO 639-1 codes */
	getSupportedLanguages(): string[];
}

/** Common constructor options. Some translators ignore some of them */
type TranslatorOptions<O extends Record<any, any> = {}> = O & {
	apiKey?: string;
	/** Merge a batch into fewer requests. May cause artifacts, not supported everywhere */
	useMultiplexing?: boolean;
	headers?: Record<string, string>;
	fetcher?: Fetcher;
};
```

# Support the project

Like AnyLang? **[Star it](https://github.com/translate-tools/core)** [![](https://img.shields.io/github/stars/translate-tools/core)](https://github.com/translate-tools/core) and tell your team. More users means edge cases found sooner and better code.

[Ideas and suggestions](https://github.com/translate-tools/core/issues/new) and pull requests are welcome.