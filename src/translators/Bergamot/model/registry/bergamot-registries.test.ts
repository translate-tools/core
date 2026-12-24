import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';

import { BergamotAggregatedRegistryProvider } from '../..';
import { TranslationDirection } from '../../types';
import { BergamotLegacyRegistryProvider } from './BergamotLegacyRegistryProvider';
import {
	BergamotMozillaRegistryProvider,
	DEFAULT_MOZILLA_REGISTRY_URL,
} from './BergamotMozillaRegistryProvider';
import { IBergamotRegistryProvider } from './types';

const models: {
	name: string;
	create(): IBergamotRegistryProvider;
	expectedLanguagePairs: TranslationDirection[];
}[] = [
	{
		name: 'BergamotMozillaRegistryProvider',
		create() {
			return new BergamotMozillaRegistryProvider();
		},
		expectedLanguagePairs: [
			{ from: 'en', to: 'ru' },
			{ from: 'ru', to: 'en' },
			{ from: 'en', to: 'tr' },
			{ from: 'tr', to: 'en' },
		],
	},
	{
		name: 'BergamotLegacyRegistryProvider',
		create() {
			return new BergamotLegacyRegistryProvider();
		},
		expectedLanguagePairs: [
			{ from: 'en', to: 'ru' },
			{ from: 'ru', to: 'en' },
		],
	},
];

describe.each(models)('$name', ({ create, expectedLanguagePairs }) => {
	test(`Provider must have all ${expectedLanguagePairs.length} expected language pairs`, async () => {
		const provider = create();

		await expect(provider.getModels()).resolves.toSatisfy((value) => {
			for (const expectedLanguages of expectedLanguagePairs) {
				expect(
					value,
					`${expectedLanguages.from}-${expectedLanguages.to}`,
				).toContainEqual(expect.objectContaining(expectedLanguages));
			}
			return true;
		});
	});
});

describe('Snapshots', () => {
	test('Full list of supported languages', async () => {
		const provider = new BergamotAggregatedRegistryProvider([
			new BergamotMozillaRegistryProvider(),
			new BergamotLegacyRegistryProvider(),
		]);

		await expect(
			provider
				.getModels()
				.then((models) =>
					Array.from(
						new Set(models.map((model) => [model.from, model.to]).flat()),
					).sort(),
				),
		).resolves.toMatchSnapshot();
	});
});

type RawMozillaCandidate = {
	sourceLanguage: string;
	targetLanguage: string;
	architecture?: string;
	releaseStatus?: string | null;
	files: Record<string, { path?: string }>;
	metrics?: Record<string, { bleu?: number }>;
};

type RawMozillaRegistry = {
	baseUrl: string;
	models: Record<string, RawMozillaCandidate[]>;
};

const resolveRegistryUrl = (baseUrl: string, path: string): string =>
	new URL(path, `${baseUrl.replace(/\/+$/, '')}/`).toString();

// Live network: validates the real production registry end to end, including the
// preference between the Mozilla and Legacy registries in the aggregated view.
describe('Live Mozilla registry selection (e2e)', () => {
	test('picks the base/Release Desktop model and aggregation agrees', async () => {
		const rawResponse = await basicFetcher(DEFAULT_MOZILLA_REGISTRY_URL, {
			responseType: 'json',
		});
		expect(rawResponse.ok).toBe(true);

		const raw = rawResponse.data as RawMozillaRegistry;
		const candidates = Object.values(raw.models)
			.flat()
			.filter(
				(candidate) =>
					candidate.sourceLanguage === 'en' &&
					candidate.targetLanguage === 'ru',
			);

		const mozillaModels = await new BergamotMozillaRegistryProvider().getModels();
		const selected = mozillaModels.find(
			(model) => model.from === 'en' && model.to === 'ru',
		);
		expect(selected).toBeDefined();

		const selectedUrl = selected?.files.model?.url;
		expect(selectedUrl).toBeDefined();

		const matched = candidates.find((candidate) => {
			const modelPath = candidate.files.model?.path;
			return (
				modelPath !== undefined &&
				resolveRegistryUrl(raw.baseUrl, modelPath) === selectedUrl
			);
		});

		expect(matched).toEqual(
			expect.objectContaining({
				architecture: 'base',
				releaseStatus: 'Release Desktop',
			}),
		);

		// The most powerful model must also lead on the primary ranking signal.
		const bleuOf = (candidate: RawMozillaCandidate): number =>
			candidate.metrics?.['flores200-plus']?.bleu ?? -Infinity;
		const bestBleu = Math.max(...candidates.map((candidate) => bleuOf(candidate)));
		expect(matched === undefined ? undefined : bleuOf(matched)).toBe(bestBleu);

		const aggregatedModels = await new BergamotAggregatedRegistryProvider([
			new BergamotMozillaRegistryProvider(),
			new BergamotLegacyRegistryProvider(),
		]).getModels();
		const aggregatedSelected = aggregatedModels.find(
			(model) => model.from === 'en' && model.to === 'ru',
		);

		expect(aggregatedSelected).toEqual(selected);
		expect(aggregatedSelected?.files.model?.url).toBe(selectedUrl);
	}, 60_000);
});
