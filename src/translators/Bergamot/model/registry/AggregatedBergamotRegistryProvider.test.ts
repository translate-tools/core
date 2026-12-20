import type { Fetcher, FetcherRequestType } from '../../../../utils/fetcher/types';

import { AggregatedBergamotRegistryProvider } from './AggregatedBergamotRegistryProvider';
import { RegistryBergamotModelProvider } from './RegistryBergamotModelProvider';
import { IBergamotRegistryProvider, RegistryTranslationModel } from './types';

const modelFor = (
	from: string,
	to: string,
	marker: string,
): RegistryTranslationModel => ({
	from,
	to,
	files: { model: { url: marker, compression: 'none' } },
	config: {},
});

const fakeRegistry = (models: RegistryTranslationModel[]): IBergamotRegistryProvider => ({
	getModels: async () => models,
});

describe('AggregatedBergamotRegistryProvider', () => {
	test('merges directions from every registry', async () => {
		const aggregator = new AggregatedBergamotRegistryProvider({
			registries: [
				fakeRegistry([modelFor('en', 'ru', 'a-model')]),
				fakeRegistry([modelFor('uk', 'en', 'b-model')]),
			],
		});

		const models = await aggregator.getModels();

		expect(models).toHaveLength(2);
		expect(models.map(({ from, to }) => `${from}-${to}`)).toEqual(['en-ru', 'uk-en']);
	});

	test('keeps only the most preferred entry for shared directions', async () => {
		const aggregator = new AggregatedBergamotRegistryProvider({
			registries: [
				fakeRegistry([modelFor('en', 'ru', 'preferred-model')]),
				fakeRegistry([modelFor('en', 'ru', 'fallback-model')]),
			],
		});

		const models = await aggregator.getModels();

		expect(models).toHaveLength(1);
		expect(models[0].files.model.url).toBe('preferred-model');
	});

	test('applies preference cascadingly across three registries', async () => {
		const aggregator = new AggregatedBergamotRegistryProvider({
			registries: [
				fakeRegistry([modelFor('en', 'ru', 'a'), modelFor('de', 'en', 'a-only')]),
				fakeRegistry([modelFor('en', 'ru', 'b'), modelFor('fr', 'en', 'b-only')]),
				fakeRegistry([modelFor('en', 'ru', 'c'), modelFor('es', 'en', 'c-only')]),
			],
		});

		const models = await aggregator.getModels();
		const urlOf = (from: string) =>
			models.find((model) => model.from === from)?.files.model.url;

		expect(models).toHaveLength(4);
		// Shared by all three: first registry wins. Unique pairs survive from their owner.
		expect(urlOf('en')).toBe('a');
		expect(urlOf('de')).toBe('a-only');
		expect(urlOf('fr')).toBe('b-only');
		expect(urlOf('es')).toBe('c-only');
	});

	test('skips failing registries with a warning and keeps the rest', async () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const aggregator = new AggregatedBergamotRegistryProvider({
				registries: [
					{
						getModels: async () => {
							throw new Error('offline');
						},
					},
					fakeRegistry([modelFor('en', 'ru', 'ok-model')]),
				],
			});

			const models = await aggregator.getModels();

			expect(models).toHaveLength(1);
			expect(warnSpy).toHaveBeenCalledWith(
				'Failed to load a Bergamot registry:',
				expect.any(Error),
			);
		} finally {
			warnSpy.mockRestore();
		}
	});

	test('rejects with the first failure reason when nothing succeeded', async () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const aggregator = new AggregatedBergamotRegistryProvider({
				registries: [
					{
						getModels: async () => {
							throw new Error('first-down');
						},
					},
					{
						getModels: async () => {
							throw new Error('second-down');
						},
					},
				],
			});

			await expect(aggregator.getModels()).rejects.toThrow('first-down');
		} finally {
			warnSpy.mockRestore();
		}
	});

	test('memoizes success and retries after total failure', async () => {
		let attempts = 0;

		const flakyRegistry: IBergamotRegistryProvider = {
			getModels: async () => {
				attempts += 1;

				if (attempts === 1) {
					throw new Error('transient');
				}

				return [modelFor('en', 'ru', 'recovered-model')];
			},
		};

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const aggregator = new AggregatedBergamotRegistryProvider({
				registries: [flakyRegistry],
			});

			await expect(aggregator.getModels()).rejects.toThrow('transient');

			const models = await aggregator.getModels();

			expect(attempts).toBe(2); // retry happened after reset-on-error

			await aggregator.getModels();

			expect(attempts).toBe(2); // memoized success: no additional fetch
		} finally {
			warnSpy.mockRestore();
		}
	});

	test('refuses construction without registries', () => {
		expect(() => new AggregatedBergamotRegistryProvider({ registries: [] })).toThrow(
			'At least one Bergamot registry is required',
		);
	});
});

const toBuffer = (text: string): ArrayBuffer => {
	const bytes = new TextEncoder().encode(text);
	const buffer = new ArrayBuffer(bytes.byteLength);

	new Uint8Array(buffer).set(bytes);

	return buffer;
};

// Integration: hand-made registries behind the real generic provider. The
// shadowed 'shared-b' files intentionally have no bodies — if preference were
// ever inverted, the download would fail loudly instead of passing silently.
const integrationEntry = (
	from: string,
	to: string,
	prefix: string,
): RegistryTranslationModel => ({
	from,
	to,
	files: {
		model: { url: `https://cdn.test/${prefix}-model.bin`, compression: 'none' },
		lex: { url: `https://cdn.test/${prefix}-lex.bin`, compression: 'none' },
		vocab: { url: `https://cdn.test/${prefix}-vocab.bin`, compression: 'none' },
	},
	config: {},
});

const integrationBodies: Record<string, string> = {
	'shared-a-model.bin': 'SHARED-FROM-FIRST-REGISTRY',
	'shared-a-lex.bin': 'LEX-A',
	'shared-a-vocab.bin': 'VOC-A',
	'german-a-model.bin': 'GERMAN-A',
	'german-a-lex.bin': 'LEX-GER',
	'german-a-vocab.bin': 'VOC-GER',
	'italian-b-model.bin': 'ITALIAN-FROM-SECOND',
	'italian-b-lex.bin': 'LEX-ITA',
	'italian-b-vocab.bin': 'VOC-ITA',
};

const createBinaryFetcher = (): Fetcher =>
	(async (url: string, options: { responseType: FetcherRequestType }) => {
		if (options.responseType !== 'arrayBuffer') {
			throw new Error('Integration mock serves binaries only');
		}

		const fileName = url.slice(url.lastIndexOf('/') + 1);
		const body = integrationBodies[fileName];

		if (body === undefined) {
			throw new Error(`Unexpected download: ${fileName}`);
		}

		return {
			headers: new Map<string, string>(),
			ok: true,
			status: 200,
			statusText: 'OK',
			data: toBuffer(body),
		};
	}) as unknown as Fetcher;

const decode = (buffer: ArrayBuffer): string => new TextDecoder().decode(buffer);

describe('Aggregated registry through RegistryBergamotModelProvider', () => {
	test('prefers the first registry and falls back for unique pairs', async () => {
		const aggregator = new AggregatedBergamotRegistryProvider({
			registries: [
				fakeRegistry([
					integrationEntry('en', 'ru', 'shared-a'),
					integrationEntry('de', 'en', 'german-a'),
				]),
				fakeRegistry([
					integrationEntry('en', 'ru', 'shared-b'),
					integrationEntry('it', 'en', 'italian-b'),
				]),
			],
		});

		const provider = new RegistryBergamotModelProvider({
			registryProvider: aggregator,
			fetcher: createBinaryFetcher(),
			downloadTimeout: 0,
		});

		const shared = await provider.getModel({ from: 'en', to: 'ru' });

		// en->ru exists in both registries: the first declared one supplied the files.
		expect(decode(shared.model)).toBe('SHARED-FROM-FIRST-REGISTRY');

		const fallback = await provider.getModel({ from: 'it', to: 'en' });

		// it->en exists only in the second registry: downloads flow from there.
		expect(decode(fallback.model)).toBe('ITALIAN-FROM-SECOND');

		expect(await provider.getAvailableModels()).toEqual([
			{ from: 'en', to: 'ru' },
			{ from: 'de', to: 'en' },
			{ from: 'it', to: 'en' },
		]);
	});
});
