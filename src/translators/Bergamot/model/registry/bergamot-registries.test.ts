import { BergamotAggregatedRegistryProvider } from '../..';
import { TranslationDirection } from '../../types';
import { BergamotLegacyRegistryProvider } from './BergamotLegacyRegistryProvider';
import { BergamotMozillaRegistryProvider } from './BergamotMozillaRegistryProvider';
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
