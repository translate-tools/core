import type { BergamotEmscriptenModule } from '@anylang/bergamot-wasm';

import { ModelBuffers, TranslationDirection } from '../types';

export type BergamotEngineOptions = {
	/**
	 * Upper bound for Bergamot's internal translation cache (0 disables caching).
	 */
	cacheSize?: number;

	/**
	 * Pre-loaded WASM binary bytes. Useful in custom bundlers or environments
	 * where fetching/reading the `.wasm` file is handled externally.
	 */
	wasmBinary?: ArrayBuffer | Uint8Array;

	/**
	 * URL to `bergamot-translator-worker.wasm` (primarily for browser environments).
	 */
	wasmUrl?: string;
};

export type BergamotWasmModuleLoader = (
	options: BergamotEngineOptions,
) => Promise<BergamotEmscriptenModule>;

export type BergamotEngineDependencies = {
	/** Defaults to the bundled WASM module loader. */
	wasmModuleLoader?: BergamotWasmModuleLoader;
};

export type BergamotTranslateTextInput = {
	text: string;
	html: boolean;
	qualityScores?: boolean;
};

export type BergamotTranslateRequest = {
	models: TranslationDirection[];
	texts: BergamotTranslateTextInput[];
};

export type BergamotTranslateResult = {
	target: {
		text: string;
	};
};

/**
 * Unified async interface for a Bergamot WASM translation runtime.
 * Implemented directly in-process by `BergamotEngine` (Node.js & Browser),
 * and can also be implemented by a future Web Worker adapter.
 */
export type IBergamotEngine = {
	/**
	 * Loads the Bergamot WASM runtime and initializes the underlying
	 * `BlockingService`. Must be called before loading models or translating.
	 */
	initialize(options?: BergamotEngineOptions): Promise<void>;

	/**
	 * Returns `true` if the direct model for `direction` is currently loaded
	 * in WASM memory, or `false` otherwise.
	 */
	hasTranslationModel(direction: TranslationDirection): Promise<boolean>;

	/**
	 * Copies the model binary buffers into aligned WASM memory and registers
	 * the direct translation model under `direction`.
	 */
	loadTranslationModel(
		direction: TranslationDirection,
		buffers: ModelBuffers,
	): Promise<void>;

	/**
	 * Releases WASM memory held by the direct model for `direction`.
	 * Resolves silently if the model is not loaded.
	 */
	freeTranslationModel(direction: TranslationDirection): Promise<void>;

	/**
	 * Translates a batch of texts using the already-loaded direct model(s)
	 * specified in `request.models` (1 model for direct, 2 for pivoting).
	 */
	translate(request: BergamotTranslateRequest): Promise<BergamotTranslateResult[]>;

	/**
	 * Releases all loaded models and shuts down the underlying WASM service.
	 */
	dispose(): Promise<void>;
};
