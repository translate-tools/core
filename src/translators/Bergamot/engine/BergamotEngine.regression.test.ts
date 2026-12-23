import {
	createCachedTestBergamotTranslator,
	downloadModelsInCache,
} from '../__tests__/testUtils';

beforeAll(async () => {
	await downloadModelsInCache([
		{ from: 'en', to: 'ru' },
		{ from: 'ru', to: 'en' },
	]);
}, 180_000);

/**
 * Regression proofs against the real engine: actual WASM module and downloaded
 * models through the existing disk-cached infrastructure (first run requires
 * network), public API only, no mocks. Each test encodes an invariant that
 * holds under ANY agreed fix policy, so the suite stays frozen across fixes.
 */
describe('BergamotEngine resource-safety regressions', () => {
	// Each duplicate load allocates roughly one model-sized WASM copy that is
	// never freed. The threshold leaves headroom for one legitimately retained
	// model; calibrate on the first red run if machines disagree.
	const RELOAD_ITERATIONS = 10;
	const STABLE_RSS_DELTA_BYTES = 200 * 1024 * 1024;

	test('Keeps memory bounded across repeated loads of one model', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			const direction = { from: 'en', to: 'ru' };
			const buffers = await modelProvider.getModel(direction);

			// Legitimate first load; the baseline is taken afterwards so only
			// incremental growth from duplicate loads counts.
			await engine.loadTranslationModel(direction, buffers);

			const rssBefore = process.memoryUsage().rss;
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
			expect(process.memoryUsage().rss - rssBefore).toBeLessThan(
				STABLE_RSS_DELTA_BYTES,
			);
		} finally {
			await engine.dispose();
		}
	}, 240_000);

	test('Rejects requests naming more than two translation models', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			// A structurally coherent pivot pair (both confirmed present in the
			// Mozilla registry), so today's silent truncation surfaces as a
			// successful-but-wrong result instead of an incidental WASM error.
			const first = { from: 'en', to: 'ru' };
			const second = { from: 'ru', to: 'en' };

			await engine.loadTranslationModel(first, await modelProvider.getModel(first));
			await engine.loadTranslationModel(
				second,
				await modelProvider.getModel(second),
			);

			// Any rejection proves the guard exists; deliberately message-agnostic
			// so the frozen test survives whatever wording the fix chooses.
			await expect(
				engine.translate({
					models: [first, second, second],
					texts: [{ text: 'Hello world', html: false }],
				}),
			).rejects.toThrow();
		} finally {
			await engine.dispose();
		}
	});

	test('Resolves with an empty result for an empty text batch', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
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
		} finally {
			await engine.dispose();
		}
	});
});
