import { createCachedTestBergamotTranslator } from '../__tests__/testUtils';

vi.setConfig({
	// Limit concurrency for accurate measurements
	maxConcurrency: 1,
});

beforeAll(async () => {
	const { modelProvider } = createCachedTestBergamotTranslator();

	await modelProvider.getModel({ from: 'en', to: 'ru' });
});

describe('BergamotEngine re-initialization stability', () => {
	// Every initialize() replaces module/service/models without disposing the
	// previous generation: each cycle orphans roughly one module plus one model
	// copy. Calibrate the threshold against the first run's measured number.
	const CYCLES = 5;
	const STABLE_RSS_DELTA_BYTES = 80 * 1024 * 1024;

	test('Repeated initialize/load cycles keep memory bounded', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			const direction = { from: 'en', to: 'ru' };
			const buffers = await modelProvider.getModel(direction);

			await engine.initialize();
			await engine.loadTranslationModel(direction, buffers);

			const rssBefore = process.memoryUsage().rss;

			for (let cycle = 1; cycle < CYCLES; cycle += 1) {
				await engine.initialize();
				await engine.loadTranslationModel(direction, buffers);
			}

			expect(process.memoryUsage().rss - rssBefore).toBeLessThan(
				STABLE_RSS_DELTA_BYTES,
			);
		} finally {
			await engine.dispose();
		}
	}, 240_000);
});
