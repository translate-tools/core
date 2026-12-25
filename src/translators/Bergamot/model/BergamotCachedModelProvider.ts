import { ModelBuffers, TranslationDirection } from '../types';
import { IBergamotModelProvider, IBergamotModelStorage } from './types';

const deduplicateDirections = (
	directions: TranslationDirection[],
): TranslationDirection[] => {
	const seen = new Set<string>();
	const unique: TranslationDirection[] = [];

	for (const direction of directions) {
		const key = `${direction.from}->${direction.to}`;
		if (!seen.has(key)) {
			seen.add(key);
			unique.push(direction);
		}
	}

	return unique;
};

/**
 * Decorator that adds read-through / write-through persistence to any
 * `IBergamotModelProvider` using an `IBergamotModelStorage`.
 *
 * - On `getModel()`: serves from storage on cache hit (zero network calls),
 *   otherwise fetches from the wrapped provider and persists to storage.
 * - On `getAvailableModels()`: combines stored and remote models, and falls back
 *   to `storage.list()` if the wrapped provider is unreachable (offline).
 */
export class BergamotCachedModelProvider implements IBergamotModelProvider {
	private readonly provider: IBergamotModelProvider;
	private readonly storage: IBergamotModelStorage;
	private readonly inFlightLoads = new Map<string, Promise<ModelBuffers>>();

	constructor(provider: IBergamotModelProvider, storage: IBergamotModelStorage) {
		this.provider = provider;
		this.storage = storage;
	}

	public async getAvailableModels(): Promise<TranslationDirection[]> {
		const storedModels = await this.storage.list().catch((reason: unknown) => {
			console.warn('Failed to list cached Bergamot models:', reason);
			return [] as TranslationDirection[];
		});

		try {
			const remoteModels = await this.provider.getAvailableModels();
			return deduplicateDirections([...storedModels, ...remoteModels]);
		} catch (reason) {
			if (storedModels.length > 0) {
				return storedModels;
			}
			throw reason;
		}
	}

	public getModel(direction: TranslationDirection): Promise<ModelBuffers> {
		const key = JSON.stringify(direction);
		let pending = this.inFlightLoads.get(key);
		if (!pending) {
			pending = (async () => {
				try {
					return await this.loadOrFetchModel(direction);
				} finally {
					this.inFlightLoads.delete(key);
				}
			})();
			this.inFlightLoads.set(key, pending);
		}
		return pending;
	}

	private async loadOrFetchModel(
		direction: TranslationDirection,
	): Promise<ModelBuffers> {
		const cached = await this.storage.get(direction).catch((reason: unknown) => {
			console.warn('Failed to read Bergamot model from cache:', reason);
			return null;
		});

		if (cached !== null) {
			return cached;
		}

		const buffers = await this.provider.getModel(direction);

		try {
			await this.storage.set(direction, buffers);
		} catch (reason) {
			console.warn('Failed to write Bergamot model to cache:', reason);
		}

		return buffers;
	}
}
