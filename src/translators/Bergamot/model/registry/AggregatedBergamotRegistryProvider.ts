import { IBergamotRegistryProvider, RegistryTranslationModel } from './types';

export type AggregatedBergamotRegistryProviderOptions = {
	/** Registries in preference order: earlier registries win shared directions. */
	registries: readonly IBergamotRegistryProvider[];
};

/**
 * Merges any number of registries into a single provider view.
 *
 * - All contributors are queried in parallel, so the merged list covers the
 *   union of their directions.
 * - For directions provided by several registries, the earliest one in
 *   preference order wins.
 * - A failing contributor is skipped with a warning; only when every
 *   contributor fails does getModels() reject with the first failure reason.
 * - Successful merges are memoized; after a total failure the next call
 *   retries from scratch.
 */
export class AggregatedBergamotRegistryProvider implements IBergamotRegistryProvider {
	private modelsPromise?: Promise<RegistryTranslationModel[]>;

	private readonly registries: readonly IBergamotRegistryProvider[];

	constructor(options: AggregatedBergamotRegistryProviderOptions) {
		if (options.registries.length === 0) {
			throw new Error('At least one Bergamot registry is required');
		}

		this.registries = options.registries;
	}

	getModels(): Promise<RegistryTranslationModel[]> {
		if (!this.modelsPromise) {
			this.modelsPromise = this.loadMergedModels().catch((error: unknown) => {
				this.modelsPromise = undefined;
				throw error;
			});
		}

		return this.modelsPromise;
	}

	private async loadMergedModels(): Promise<RegistryTranslationModel[]> {
		const results = await Promise.allSettled(
			this.registries.map((registry) => registry.getModels()),
		);

		const merged = new Map<string, RegistryTranslationModel>();

		for (const result of results) {
			if (result.status === 'rejected') {
				console.warn('Failed to load a Bergamot registry:', result.reason);
				continue;
			}

			for (const model of result.value) {
				const key = `${model.from}-${model.to}`;

				// First insertion wins: settled results stay aligned with preference order.
				if (!merged.has(key)) {
					merged.set(key, model);
				}
			}
		}

		const rejected = results.filter(
			(result): result is PromiseRejectedResult => result.status === 'rejected',
		);

		// Nothing worked: report truthfully instead of returning a misleading empty list.
		if (rejected.length === results.length) {
			throw rejected[0].reason;
		}

		return [...merged.values()];
	}
}
