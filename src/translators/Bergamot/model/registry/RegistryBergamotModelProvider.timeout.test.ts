import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';

import {
	DEFAULT_BERGAMOT_REGISTRY_URL,
	LegacyBergamotRegistryProvider,
} from './LegacyBergamotRegistryProvider';
import { RegistryBergamotModelProvider } from './RegistryBergamotModelProvider';

/**
 * Timeout-honesty proof against the live registry: a 10 ms budget cannot cover
 * any multi-megabyte model download, so getModel must abort promptly and reject
 * with the URL-naming wrapper error instead of hanging or silently succeeding.
 * Expected green today; a failure here means the AbortSignal plumbing is broken.
 */
describe('RegistryBergamotModelProvider downloadTimeout', () => {
	test('Aborts over-budget downloads with an explanatory rejection', async () => {
		const provider = new RegistryBergamotModelProvider({
			registryProvider: new LegacyBergamotRegistryProvider({
				registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
				fetcher: basicFetcher,
			}),
			fetcher: basicFetcher,
			downloadTimeout: 10,
		});

		// The wrapper phrases prove the abort flowed through the documented error
		// wrapping for the requested direction's model file.
		await expect(provider.getModel({ from: 'en', to: 'ru' })).rejects.toThrow(
			/Could not fetch[\s\S]*enru/,
		);
	}, 60_000);
});
