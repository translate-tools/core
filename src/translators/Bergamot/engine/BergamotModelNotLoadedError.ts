import { TranslationDirection } from '../types';

/**
 * Thrown by the engine when a translation request references a model that is
 * not currently resident in WASM memory (never loaded, freed, or evicted).
 */
export class BergamotModelNotLoadedError extends Error {
	public readonly code = 'BERGAMOT_MODEL_NOT_LOADED';
	public readonly direction: TranslationDirection;

	constructor(direction: TranslationDirection) {
		super(`Translation model "${direction.from}->${direction.to}" is not loaded`);
		this.name = 'BergamotModelNotLoadedError';
		this.direction = direction;
	}
}
