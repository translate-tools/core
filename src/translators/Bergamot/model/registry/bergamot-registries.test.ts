import { basicFetcher } from '../../../../utils';
import { LanguagesDirection } from '../../types';
import {
	DEFAULT_BERGAMOT_REGISTRY_URL,
	LegacyBergamotRegistryProvider,
} from './LegacyBergamotRegistryProvider';
import {
	MozillaBergamotRegistryProvider,
	DEFAULT_MOZILLA_REGISTRY_URL,
} from './MozillaBergamotRegistryProvider';
import { IBergamotRegistryProvider } from './types';

const models: {
	name: string;
	create(): IBergamotRegistryProvider;
	expectedLanguagePairs: LanguagesDirection[];
}[] = [
	{
		name: 'MozillaBergamotRegistryProvider',
		create() {
			return new MozillaBergamotRegistryProvider(basicFetcher, {
				registryUrl: DEFAULT_MOZILLA_REGISTRY_URL,
				architecturePriority: ['base', 'base-memory', 'tiny'],
			});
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
			return new LegacyBergamotRegistryProvider({
				registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
				fetcher: basicFetcher,
			});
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
