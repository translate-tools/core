import { ModelBuffers, TranslationDirection } from '../types';

import { BergamotCachedModelProvider } from './BergamotCachedModelProvider';
import { IBergamotModelProvider, IBergamotModelStorage } from './types';

describe('BergamotCachedModelProvider', () => {
	test('Serves model from storage on cache hit without calling underlying provider', async () => {
		const fakeBuffers: ModelBuffers = {
			model: new ArrayBuffer(8),
			shortlist: new ArrayBuffer(4),
			vocabs: [new ArrayBuffer(2)],
			qualityModel: null,
			config: {},
		};

		const store = new Map<string, ModelBuffers>();
		const storage: IBergamotModelStorage = {
			list: async () =>
				Array.from(store.keys()).map(
					(k) => JSON.parse(k) as TranslationDirection,
				),
			has: async (dir) => store.has(JSON.stringify(dir)),
			get: async (dir) => store.get(JSON.stringify(dir)) ?? null,
			set: async (dir, buffers) => {
				store.set(JSON.stringify(dir), buffers);
			},
			delete: async (dir) => {
				store.delete(JSON.stringify(dir));
			},
		};

		const getModelSpy = vi.fn(async () => fakeBuffers);
		const underlyingProvider: IBergamotModelProvider = {
			getAvailableModels: async () => [{ from: 'en', to: 'ru' }],
			getModel: getModelSpy,
		};

		const cachedProvider = new BergamotCachedModelProvider(
			underlyingProvider,
			storage,
		);

		// First call: cache miss -> downloads & writes to storage
		await cachedProvider.getModel({ from: 'en', to: 'ru' });
		expect(getModelSpy).toHaveBeenCalledTimes(1);

		// Second call: cache hit -> served from storage, zero calls to underlying provider
		await cachedProvider.getModel({ from: 'en', to: 'ru' });
		expect(getModelSpy).toHaveBeenCalledTimes(1);
	});
});
