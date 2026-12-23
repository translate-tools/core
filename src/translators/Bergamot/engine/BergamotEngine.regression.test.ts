import {
	createCachedTestBergamotTranslator,
	createTrackedWasmModuleLoader,
	downloadModelsInCache,
	getModelBuffersByteLength,
} from '../__tests__/testUtils';

import { BergamotEngine } from './BergamotEngine';

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'ru', to: 'en' },
		]),
	180_000,
);

/**
 * Regression proofs against the real engine: actual WASM module and downloaded
 * models through the existing disk-cached infrastructure (first run requires
 * network), public API only, no mocks. Each test encodes an invariant that
 * holds under ANY agreed fix policy, so the suite stays frozen across fixes.
 */
describe('BergamotEngine resource-safety regressions', () => {
	const RELOAD_ITERATIONS = 10;

	test('Keeps memory bounded across repeated loads of one model', async () => {
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({ wasmModuleLoader: tracker.wasmModuleLoader });
		const { modelProvider } = createCachedTestBergamotTranslator({ engine });
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const direction = { from: 'en', to: 'ru' };
		const buffers = await modelProvider.getModel(direction);
		const generationBytes = getModelBuffersByteLength(buffers);

		// Legitimate first load; every subsequent load replaces the previous one.
		await engine.loadTranslationModel(direction, buffers);

		let settled = 0;

		for (let i = 0; i < RELOAD_ITERATIONS; i += 1) {
			try {
				await engine.loadTranslationModel(direction, buffers);
			} catch {
				// Duplicate-load fixes may either reject or silently replace;
				// both count as settled below.
			}

			settled += 1;
		}

		expect(settled).toBe(RELOAD_ITERATIONS);
		expect(tracker.generations).toHaveLength(1);

		const [generation] = tracker.generations;
		const totalLoads = RELOAD_ITERATIONS + 1;

		expect(generation.models).toHaveLength(totalLoads);
		expect(generation.allocatedBytes).toBe(generationBytes * totalLoads);
		expect(generation.models.filter((model) => model.deleteCalls === 0)).toHaveLength(
			1,
		);
		expect(generation.models.filter((model) => model.deleteCalls === 1)).toHaveLength(
			RELOAD_ITERATIONS,
		);

		await engine.dispose();

		expect(generation.models.every((model) => model.deleteCalls === 1)).toBe(true);
		expect(generation.services).toHaveLength(1);
		expect(generation.services[0].deleteCalls).toBe(1);
	}, 240_000);

	test('Rejects requests naming more than two translation models', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		// A structurally coherent pivot pair (both confirmed present in the
		// Mozilla registry), so today's silent truncation surfaces as a
		// successful-but-wrong result instead of an incidental WASM error.
		const first = { from: 'en', to: 'ru' };
		const second = { from: 'ru', to: 'en' };

		await engine.loadTranslationModel(first, await modelProvider.getModel(first));
		await engine.loadTranslationModel(second, await modelProvider.getModel(second));

		// Any rejection proves the guard exists; deliberately message-agnostic
		// so the frozen test survives whatever wording the fix chooses.
		await expect(
			engine.translate({
				models: [first, second, second],
				texts: [{ text: 'Hello world', html: false }],
			}),
		).rejects.toThrow();
	});

	test('Resolves with an empty result for an empty text batch', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const direction = { from: 'en', to: 'ru' };

		await engine.loadTranslationModel(
			direction,
			await modelProvider.getModel(direction),
		);

		// An empty batch is a legal request shape (the interface puts no
		// minimum on texts), so the engine must resolve with an empty result
		// instead of aborting inside WASM on empty input vectors.
		const results = await engine.translate({
			models: [direction],
			texts: [],
		});

		expect(results).toEqual([]);
	});
});
