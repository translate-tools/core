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

	/**
	 * Byte budget for models kept resident in WASM memory. When a load would
	 * exceed it, the residency manager evicts other models. Omit for no limit.
	 * On `initialize` it rewrites the active residency policy to the built-in
	 * LRU with this budget, overriding an injected `modelResidency` for that
	 * initialization.
	 */
	maxLoadedModelBytes?: number;
};

export type BergamotWasmModuleLoader = (
	options: BergamotEngineOptions,
) => Promise<BergamotEmscriptenModule>;

export type BergamotEngineDependencies = {
	/** Defaults to the bundled WASM module loader. */
	wasmModuleLoader?: BergamotWasmModuleLoader;

	/**
	 * Residency policy used by `initialize` when `maxLoadedModelBytes` is not
	 * set; defaults to an unlimited LRU residency manager.
	 */
	modelResidency?: IBergamotModelResidencyManager;
};

export type BergamotModelLoadRequest = {
	direction: TranslationDirection;
	buffers: ModelBuffers;
};

export type BergamotLoadTranslationModelsOptions = {
	/**
	 * Directions that must remain resident while the requests are admitted,
	 * e.g. the other legs of an in-flight translation route.
	 */
	protectedDirections?: readonly TranslationDirection[];
};

export type BergamotResidentModel = {
	direction: TranslationDirection;
	/** Accounted WASM bytes owned by the model. */
	sizeBytes: number;
};

export type BergamotModelAdmissionRequest = {
	incoming: readonly BergamotResidentModel[];
	/** Residents that the engine must not evict for this admission. */
	protectedDirections?: readonly TranslationDirection[];
};

export type BergamotModelAdmissionPlan = {
	/** Resident directions to free, in eviction order, before allocating incoming. */
	victims: readonly TranslationDirection[];
};

export type BergamotModelFreedReason = 'evicted' | 'released' | 'replaced' | 'reset';

export type BergamotModelFreedEvent = {
	directions: readonly TranslationDirection[];
	reason: BergamotModelFreedReason;
};

export type BergamotModelUsageEvent = {
	directions: readonly TranslationDirection[];
};

export type BergamotModelResidencyStatus = {
	limitBytes: number;
	usedBytes: number;
	residents: readonly BergamotResidentModel[];
};

/**
 * Policy that decides which resident translation models may stay in WASM
 * memory under a byte budget. The engine measures costs and owns WASM handles;
 * the manager owns budget accounting, eviction ordering, and usage history.
 *
 * All methods are synchronous. `planAdmission` must be side-effect free and
 * must never nominate incoming or protected directions as victims.
 */
export type IBergamotModelResidencyManager = {
	planAdmission(request: BergamotModelAdmissionRequest): BergamotModelAdmissionPlan;

	/** Report models that became resident after successful WASM allocation. */
	recordLoaded(models: readonly BergamotResidentModel[]): void;

	/** Report WASM handles that were actually released. */
	recordFreed(event: BergamotModelFreedEvent): void;

	/** Report translation traffic for usage-aware policies. */
	recordUsed(event: BergamotModelUsageEvent): void;

	/** Engine generation was replaced or disposed: forget residents and history. */
	reset(): void;

	getStatus(): BergamotModelResidencyStatus;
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
	 * Copies model binary buffers into aligned WASM memory and registers the
	 * direct translation models. Applies the residency manager's eviction plan
	 * when the memory budget would be exceeded; a capacity failure leaves every
	 * resident model intact. Requests within one batch are admitted together.
	 */
	loadTranslationModels(
		requests: readonly BergamotModelLoadRequest[],
		options?: BergamotLoadTranslationModelsOptions,
	): Promise<void>;

	/**
	 * Releases WASM memory held by the direct models for `directions`.
	 * Directions that are not loaded are ignored.
	 */
	freeTranslationModels(directions: readonly TranslationDirection[]): Promise<void>;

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
