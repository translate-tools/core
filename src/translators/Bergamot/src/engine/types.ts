import { LanguagesDirection, ModelBuffers } from '../types';

export type BergamotEngineOptions = {
	/**
	 * Upper bound for Bergamot's internal translation cache (0 disables caching).
	 */
	cacheSize?: number;

	/**
	 * Use Firefox Nightly's native mozIntGemm module if available.
	 */
	useNativeIntGemm?: boolean;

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

export type BergamotTranslateTextInput = {
	text: string;
	html: boolean;
	qualityScores?: boolean;
};

export type BergamotTranslateRequest = {
	models: LanguagesDirection[];
	texts: BergamotTranslateTextInput[];
};

export type BergamotTranslateResult = {
	target: {
		text: string;
	};
};

/**
 * Unified async interface for a Bergamot translation engine.
 * Implemented directly in-process by `BergamotEngine` (Node.js & Browser),
 * and can also be implemented by a future Web Worker adapter.
 */
export type IBergamotEngine = {
	initialize(options?: BergamotEngineOptions): Promise<void>;
	hasTranslationModel(direction: LanguagesDirection): Promise<boolean>;
	loadTranslationModel(
		direction: LanguagesDirection,
		buffers: ModelBuffers,
	): Promise<void>;
	freeTranslationModel(direction: LanguagesDirection): Promise<void>;
	translate(request: BergamotTranslateRequest): Promise<BergamotTranslateResult[]>;
	dispose(): Promise<void>;
};
