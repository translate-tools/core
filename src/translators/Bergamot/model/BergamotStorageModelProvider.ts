import { ModelBuffers, TranslationDirection } from '../types';
import { IBergamotModelProvider, IBergamotModelStorage } from './types';

/**
 * Pure offline model provider backed exclusively by an `IBergamotModelStorage`.
 * Never makes network requests; only exposes models already persisted in storage.
 */
export class BergamotStorageModelProvider implements IBergamotModelProvider {
	private readonly storage: IBergamotModelStorage;

	constructor(storage: IBergamotModelStorage) {
		this.storage = storage;
	}

	public getAvailableModels(): Promise<TranslationDirection[]> {
		return this.storage.list();
	}

	public async getModel(direction: TranslationDirection): Promise<ModelBuffers> {
		const buffers = await this.storage.get(direction);
		if (!buffers) {
			throw new Error(
				`Model '${direction.from}' -> '${direction.to}' is not found in storage`,
			);
		}
		return buffers;
	}
}
