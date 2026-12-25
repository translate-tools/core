import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';
import {
	createTrackedWasmModuleLoader,
	getModelBuffersByteLength,
} from '../__tests__/wasmTracking';

import { BergamotEngine } from './BergamotEngine';

vi.setConfig({
	// Repeated real WASM boots and model loads are the baseline workload here.
	testTimeout: 240_000,
});

beforeAll(() => downloadModelsInCache([{ from: 'en', to: 'ru' }]), 180_000);

const SHARED_DIRECTION = { from: 'en', to: 'ru' };
const CYRILLIC_PATTERN = /[\u0400-\u04FF]/;

const deleteCounts = (handles: { deleteCalls: number }[]): number[] =>
	handles.map((handle) => handle.deleteCalls);

const createTrackedEngine = () => {
	const tracker = createTrackedWasmModuleLoader();
	const engine = new BergamotEngine({ wasmModuleLoader: tracker.wasmModuleLoader });
	const { modelProvider } = createCachedTestModelProvider();

	return { tracker, engine, modelProvider };
};

describe('BergamotEngine failure-path cleanup', () => {
	// The throw is triggered through the documented rejection path (translating
	// an unloaded direction). The invariant under test is that every rejected
	// call allocates two temporary WASM vectors and releases both. Current
	// contract: synchronous throw; the counter below proves the trigger fired
	// on every iteration.
	const ITERATIONS = 5000;
	const TEXTS_PER_CALL = 50;

	const LONG_TEXT = 'lorem ipsum dolor sit amet consectetur '.repeat(8);

	test('Rejected translate calls release every temporary allocation', async () => {
		const { tracker, engine } = createTrackedEngine();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const missing = { from: 'zz', to: 'qq' };
		const texts = Array.from({ length: TEXTS_PER_CALL }, () => ({
			text: LONG_TEXT,
			html: false,
		}));

		let thrown = 0;

		for (let i = 0; i < ITERATIONS; i += 1) {
			try {
				engine.translate({ models: [missing], texts });
			} catch {
				thrown += 1;
			}
		}

		expect(thrown).toBe(ITERATIONS);
		expect(tracker.generations).toHaveLength(1);

		const [generation] = tracker.generations;

		expect(generation.models).toHaveLength(0);
		expect(generation.vectors).toHaveLength(ITERATIONS * 2);

		const vectorDeleteCalls = generation.vectors.map((vector) => vector.deleteCalls);

		expect(vectorDeleteCalls.every((calls) => calls === 1)).toBe(true);

		await engine.dispose();
		expect(generation.services).toHaveLength(1);
		expect(generation.services[0].deleteCalls).toBe(1);
	});
});

describe('BergamotEngine multibyte chunking stress', () => {
	test('Chunks CJK-dense text deterministically past seams', async () => {
		const { engine, modelProvider } = createTrackedEngine();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		await engine.loadTranslationModels([
			{
				direction: SHARED_DIRECTION,
				buffers: await modelProvider.getModel(SHARED_DIRECTION),
			},
		]);

		// Multi-byte throughout, far past segmentation word counts, with emoji
		// interleaved so chunk boundaries repeatedly land near surrogate pairs.
		const segment = '翻译引擎必须正确处理中文段落。';
		const denseText = Array.from({ length: 30 }, (_, i) =>
			i % 7 === 0 ? `${segment} 🚀 ${i}` : segment,
		).join(' ');

		const first = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: denseText, html: false }],
		});
		const second = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: denseText, html: false }],
		});

		expect(first[0].target.text.length).toBeGreaterThan(0);
		expect(second).toEqual(first);
	});
});

describe('BergamotEngine re-initialization lifecycle', () => {
	const CYCLES = 5;

	test('Disposes every previous generation and remains functional', async () => {
		const { tracker, engine, modelProvider } = createTrackedEngine();
		onTestFinished(() => engine.dispose());

		const direction = SHARED_DIRECTION;
		const buffers = await modelProvider.getModel(direction);
		const generationBytes = getModelBuffersByteLength(buffers);

		for (let cycle = 0; cycle < CYCLES; cycle += 1) {
			await engine.initialize();
			await engine.loadTranslationModels([{ direction, buffers }]);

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

describe('BergamotEngine repeated load lifecycle', () => {
	const RELOAD_ITERATIONS = 10;

	test('Keeps memory bounded across repeated loads of one model', async () => {
		const { tracker, engine, modelProvider } = createTrackedEngine();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const direction = SHARED_DIRECTION;
		const buffers = await modelProvider.getModel(direction);
		const generationBytes = getModelBuffersByteLength(buffers);

		// Legitimate first load; every subsequent load replaces the previous one.
		await engine.loadTranslationModels([{ direction, buffers }]);

		let settled = 0;

		for (let i = 0; i < RELOAD_ITERATIONS; i += 1) {
			try {
				await engine.loadTranslationModels([{ direction, buffers }]);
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
	});
});
