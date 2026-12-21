import type { Fetcher } from '../../../../utils/fetcher/types';

import { MozillaBergamotRegistryProvider } from './MozillaBergamotRegistryProvider';

const REGISTRY_URL = 'https://registry.test/models.json';

// Mirrors the live prod registry shape, including the top-level `generated` key
// (stripped by zod) and the modelStatistics/metrics signals used for ranking.
const fixture = {
	generated: '2026-12-20T00:44:04Z',
	baseUrl: 'https://cdn.test/',
	models: {
		'ar-en': [
			{
				architecture: 'base',
				releaseStatus: null,
				sourceLanguage: 'ar',
				targetLanguage: 'en',
				files: {
					lexicalShortlist: { path: 'models/ar-en/a/lex.bin' },
					model: {
						path: 'models/ar-en/a/model.bin',
						uncompressedSize: 42_992_955,
						uncompressedHash: 'BASE-HASH',
					},
					vocab: { path: 'models/ar-en/a/vocab.spm' },
				},
				modelStatistics: { parameters: 42_686_774 },
				metrics: { 'flores200-plus': { bleu: 39.329 } },
			},
			{
				architecture: 'base-memory',
				releaseStatus: 'Release',
				sourceLanguage: 'ar',
				targetLanguage: 'en',
				files: {
					lexicalShortlist: { path: 'models/ar-en/b/lex.bin' },
					model: {
						path: 'models/ar-en/b/model.bin',
						uncompressedSize: 31_561_787,
						uncompressedHash: 'BMEM-HASH',
					},
					vocab: { path: 'models/ar-en/b/vocab.spm' },
				},
				modelStatistics: { parameters: 31_248_966 },
				metrics: { 'flores200-plus': { bleu: 38.8531 } },
			},
		],
		'en-fi': [
			{
				architecture: 'base',
				releaseStatus: null,
				sourceLanguage: 'en',
				targetLanguage: 'fi',
				files: {
					model: {
						path: 'models/en-fi/n0/model.bin',
						uncompressedSize: 30_000_000,
						uncompressedHash: 'NULL-STATUS-HASH',
					},
				},
				modelStatistics: { parameters: 31_248_966 },
				metrics: { 'flores200-plus': { bleu: 50 } },
			},
			{
				architecture: 'base',
				releaseStatus: 'Release',
				sourceLanguage: 'en',
				targetLanguage: 'fi',
				files: {
					model: {
						path: 'models/en-fi/n1/model.bin',
						uncompressedSize: 30_000_000,
						uncompressedHash: 'RELEASE-HASH',
					},
				},
				modelStatistics: { parameters: 31_248_966 },
				metrics: { 'flores200-plus': { bleu: 50 } },
			},
		],
	},
};

const createMockFetcher = (): Fetcher =>
	(async () => ({
		headers: new Map<string, string>(),
		ok: true,
		status: 200,
		statusText: 'OK',
		data: fixture,
	})) as unknown as Fetcher;

const createProvider = (selection?: { maxModelBytes?: number }) =>
	new MozillaBergamotRegistryProvider({
		fetcher: createMockFetcher(),
		registryUrl: REGISTRY_URL,
		...(selection === undefined ? {} : { selection }),
	});

describe('MozillaBergamotRegistryProvider selection', () => {
	test('picks the highest-BLEU candidate without configuration', async () => {
		const models = await createProvider().getModels();

		expect(models).toHaveLength(2);

		const arEn = models.find((model) => model.from === 'ar' && model.to === 'en');

		// base has higher BLEU despite the unofficial release status.
		expect(arEn?.files.model?.expectedSha256Hash).toBe('BASE-HASH');
	});

	test('formal release breaks ties between equal candidates', async () => {
		const models = await createProvider().getModels();

		const enFi = models.find((model) => model.from === 'en' && model.to === 'fi');

		expect(enFi?.files.model?.expectedSha256Hash).toBe('RELEASE-HASH');
	});

	test('eliminates oversized candidates above maxModelBytes', async () => {
		const models = await createProvider({ maxModelBytes: 40_000_000 }).getModels();

		const arEn = models.find((model) => model.from === 'ar' && model.to === 'en');

		// base (42.9 MB) exceeds the cap; base-memory (31.5 MB) becomes the pick.
		expect(arEn?.files.model?.expectedSha256Hash).toBe('BMEM-HASH');
	});

	test('throws a descriptive error when no candidate fits the budget', async () => {
		await expect(
			createProvider({ maxModelBytes: 25_000_000 }).getModels(),
		).rejects.toThrow(/No Mozilla model within maxModelBytes=25000000 for 'ar-en'/);
	});
});
