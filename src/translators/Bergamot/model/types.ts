import { ModelBuffers, TranslationDirection } from '../types';

/**
 * Contract for any source of direct Bergamot translation models
 * (e.g. remote HTTP registry, local disk/IDB storage, or a caching decorator).
 *
 * Implementations only deal with direct `from -> to` models; multi-step
 * pivoting is handled separately by `IBergamotModelRouter`.
 */
export interface IBergamotModelProvider {
	/**
	 * Returns all direct language pairs (`from -> to`) currently available
	 * from this provider. Used by the router to determine whether a direct
	 * or pivoted translation route exists.
	 */
	getAvailableModels(): Promise<TranslationDirection[]>;

	/**
	 * Loads the binary buffers (model, shortlist, vocabs, optional quality model)
	 * and Marian configuration for a single direct language pair.
	 * Throws if the requested direct model is not available or cannot be loaded.
	 */
	getModel(direction: TranslationDirection): Promise<ModelBuffers>;
}

/**
 * Pure key-value persistence contract for storing direct Bergamot models
 * (e.g. Node.js filesystem, browser IndexedDB, OPFS, or in-memory Map).
 *
 * Storage implementations know nothing about HTTP registries, caching policies,
 * or language pivoting.
 */
export interface IBergamotModelStorage {
	/**
	 * Lists all direct language pairs (`from -> to`) currently persisted in storage.
	 * Enables offline availability checks and offline routing without network access.
	 */
	list(): Promise<TranslationDirection[]>;

	/**
	 * Returns `true` if the direct model for `direction` is completely persisted
	 * and readable from storage, or `false` otherwise.
	 */
	has(direction: TranslationDirection): Promise<boolean>;

	/**
	 * Reads the persisted binary buffers and Marian configuration for a single
	 * direct model pair. Returns `null` if the model is not in storage.
	 */
	get(direction: TranslationDirection): Promise<ModelBuffers | null>;

	/**
	 * Persists the binary buffers and Marian configuration for a single direct
	 * model pair, overwriting any previously stored data for that pair.
	 */
	set(direction: TranslationDirection, buffers: ModelBuffers): Promise<void>;

	/**
	 * Removes the persisted model for `direction` from storage.
	 * Resolves silently if the model is not present.
	 */
	delete(direction: TranslationDirection): Promise<void>;
}

/**
 * Stateless routing contract that resolves how to translate between two languages
 * using a given set of available direct models.
 */
export interface IBergamotModelRouter {
	/**
	 * Computes the ordered sequence of direct models needed to translate `direction`
	 * (e.g. `[from -> to]` for a direct model, or `[from -> pivot, pivot -> to]`
	 * when pivoting through an intermediate language).
	 *
	 * Returns `null` when no valid route exists among `availableModels`.
	 * Does not throw on missing routes so callers can perform non-throwing checks.
	 */
	findRoute(
		availableModels: readonly TranslationDirection[],
		direction: TranslationDirection,
	): TranslationDirection[] | null;
}
