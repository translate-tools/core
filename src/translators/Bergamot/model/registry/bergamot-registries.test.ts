import { LanguagesDirection } from '../../types';
import { LegacyBergamotRegistryProvider } from './LegacyBergamotRegistryProvider';
import { MozillaBergamotRegistryProvider } from './MozillaBergamotRegistryProvider';
import { IBergamotRegistryProvider } from './types';

const models: {
	name: string;
	create(): IBergamotRegistryProvider;
	expectedLanguagePairs: LanguagesDirection[];
}[] = [
	{
		name: 'MozillaBergamotRegistryProvider',
		create() {
			return new MozillaBergamotRegistryProvider();
		},
		expectedLanguagePairs: [
			{ from: 'en', to: 'ru' },
			{ from: 'ru', to: 'en' },
			{ from: 'en', to: 'tr' },
			{ from: 'tr', to: 'en' },
		],
	},
	{
		name: 'LegacyBergamotRegistryProvider',
		create() {
			return new LegacyBergamotRegistryProvider();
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
