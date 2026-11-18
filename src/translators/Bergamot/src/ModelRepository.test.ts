import { MemoryModelCache } from './runtime/ModelCache';
import { ModelPlatform } from './runtime/ModelPlatform';
import { ModelRepository } from './ModelRepository';

const modelBuffer = new Uint8Array([1, 2, 3]).buffer;
const registry = {
	enfr: {
		model: { name: 'model.bin', expectedSha256Hash: 'model-hash', size: 3 },
		lex: { name: 'lex.bin', expectedSha256Hash: 'lex-hash', size: 3 },
		vocab: { name: 'vocab.spm', expectedSha256Hash: 'vocab-hash', size: 3 },
	},
};

describe('ModelRepository', () => {
	test('caches model files and avoids repeat downloads', async () => {
		const cache = new MemoryModelCache();
		const fetchModelFile = vi.fn(async () => modelBuffer.slice(0));
		const platform: ModelPlatform = {
			fetchRegistry: async () => registry,
			fetchModelFile,
		};
		const repository = new ModelRepository(platform, cache, {
			registryUrl: 'https://registry.test/index.json',
		});

		const first = await repository.getTranslationModel({ from: 'en', to: 'fr' });
		const second = await repository.getTranslationModel({ from: 'en', to: 'fr' });

		expect(first.model).toEqual(modelBuffer);
		expect(second.model).toEqual(modelBuffer);
		expect(fetchModelFile).toHaveBeenCalledTimes(3);
		expect(cache.size).toBe(3);
	});

	test('deduplicates concurrent file downloads', async () => {
		const cache = new MemoryModelCache();
		const releaseDownloads: Array<() => void> = [];
		const fetchModelFile = vi.fn(
			() =>
				new Promise<ArrayBuffer>((resolve) => {
					releaseDownloads.push(() => resolve(modelBuffer.slice(0)));
				}),
		);
		const platform: ModelPlatform = {
			fetchRegistry: async () => registry,
			fetchModelFile,
		};
		const firstRepository = new ModelRepository(platform, cache, {
			registryUrl: 'https://registry.test/index.json',
		});
		const secondRepository = new ModelRepository(platform, cache, {
			registryUrl: 'https://registry.test/index.json',
		});

		const first = firstRepository.getTranslationModel({ from: 'en', to: 'fr' });
		const second = secondRepository.getTranslationModel({ from: 'en', to: 'fr' });
		await vi.waitFor(() => expect(fetchModelFile).toHaveBeenCalledTimes(3));
		releaseDownloads.forEach((release) => release());
		await Promise.all([first, second]);
		expect(fetchModelFile).toHaveBeenCalledTimes(3);
	});
});