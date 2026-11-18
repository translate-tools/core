import { BergamotTranslator } from './src/BergamotTranslator';
import { NodeModelCache } from './src/runtime/ModelCache';
import { NodeModelPlatform } from './src/runtime/ModelPlatform';

describe('BergamotTranslator integration', () => {
	test(
		'translates locally and reuses downloaded model files',
		async () => {
			const cache = new NodeModelCache();
			const platform = new NodeModelPlatform();
			const fetchModelFile = vi.spyOn(platform, 'fetchModelFile');
			const translator = new BergamotTranslator({
				dependencies: { modelCache: cache, modelPlatform: platform },
			});
			const first = await translator.translate('Hello world', 'en', 'fr');
			const firstDownloadCount = fetchModelFile.mock.calls.length;
			const secondTranslator = new BergamotTranslator({
				dependencies: { modelCache: cache, modelPlatform: platform },
			});
			const second = await secondTranslator.translate('Good morning', 'en', 'fr');

			expect(first).toEqual(expect.any(String));
			expect(first.trim().length).toBeGreaterThan(0);
			expect(first).not.toBe('Hello world');
			expect(second).toEqual(expect.any(String));
			expect(second.trim().length).toBeGreaterThan(0);
			expect(firstDownloadCount).toBe(3);
			expect(fetchModelFile).toHaveBeenCalledTimes(firstDownloadCount);
			translator.delete();
			secondTranslator.delete();
		},
		180_000,
	);
});