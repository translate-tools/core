import {
	createCachedTestBergamotTranslator,
	createTrackedWasmModuleLoader,
	downloadModelsInCache,
	getModelBuffersByteLength,
} from '../__tests__/testUtils';

import { BergamotEngine } from './BergamotEngine';

vi.setConfig({
	// Repeated real WASM generation boots dominate this file's baseline.
	testTimeout: 240_000,
});

beforeAll(() => downloadModelsInCache([{ from: 'en', to: 'ru' }]), 180_000);

const CYRILLIC_PATTERN = /[\u0400-\u04FF]/;

const deleteCounts = (handles: { deleteCalls: number }[]): number[] =>
	handles.map((handle) => handle.deleteCalls);

describe('BergamotEngine re-initialization lifecycle', () => {
	const CYCLES = 5;

	test('Disposes every previous generation and remains functional', async () => {
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({ wasmModuleLoader: tracker.wasmModuleLoader });
		const { modelProvider } = createCachedTestBergamotTranslator({ engine });
		onTestFinished(() => engine.dispose());

		const direction = { from: 'en', to: 'ru' };
		const buffers = await modelProvider.getModel(direction);
		const generationBytes = getModelBuffersByteLength(buffers);

		for (let cycle = 0; cycle < CYCLES; cycle += 1) {
			await engine.initialize();
			await engine.loadTranslationModel(direction, buffers);

			expect(await engine.hasTranslationModel(direction)).toBe(true);

			const [result] = await engine.translate({
				models: [direction],
				texts: [{ text: 'Hello world', html: false }],
			});

			expect(result.target.text).toMatch(CYRILLIC_PATTERN);

			expect(tracker.generations).toHaveLength(cycle + 1);

			const current = tracker.generations[cycle];

			expect(current.allocatedBytes).toBe(generationBytes);
			expect(current.services).toHaveLength(1);
			expect(current.models).toHaveLength(1);

			for (const previous of tracker.generations.slice(0, cycle)) {
				expect(deleteCounts(previous.services)).toEqual([1]);
				expect(deleteCounts(previous.models)).toEqual([1]);
			}

			expect(deleteCounts(current.services)).toEqual([0]);
			expect(deleteCounts(current.models)).toEqual([0]);

			const liveGenerations = tracker.generations.filter((generation) =>
				generation.models.some((model) => model.deleteCalls === 0),
			);

			expect(liveGenerations).toEqual([current]);
		}

		const generations = tracker.generations;

		await engine.dispose();

		for (const generation of generations) {
			expect(deleteCounts(generation.services)).toEqual([1]);
			expect(deleteCounts(generation.models)).toEqual([1]);
		}

		expect(
			generations.filter((generation) =>
				generation.models.some((model) => model.deleteCalls === 0),
			),
		).toEqual([]);

		// dispose() is idempotent: a second call must not delete handles again.
		await engine.dispose();

		for (const generation of generations) {
			expect(deleteCounts(generation.services)).toEqual([1]);
			expect(deleteCounts(generation.models)).toEqual([1]);
		}
	});
});
