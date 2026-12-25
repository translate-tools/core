import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';

import { BergamotEngine } from './BergamotEngine';

vi.setConfig({
	// Covers WASM boot and loading cached models without per-test download waits.
	testTimeout: 60_000,
});

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'ru', to: 'en' },
		]),
	180_000,
);

const SHARED_DIRECTION = { from: 'en', to: 'ru' };

const createEngineWithProvider = () => {
	const { modelProvider } = createCachedTestModelProvider();

	return { engine: new BergamotEngine(), modelProvider };
};

describe('BergamotEngine input boundaries', () => {
	// One shared engine for the whole battery: wasm init and model load are
	// paid once through a memoized boot running inside the first test's timeout.
	const { engine, modelProvider } = createEngineWithProvider();

	let bootPromise: Promise<void> | null = null;

	const boot = (): Promise<void> => {
		if (!bootPromise) {
			bootPromise = (async () => {
				await engine.initialize();

				const buffers = await modelProvider.getModel(SHARED_DIRECTION);

				await engine.loadTranslationModels([
					{ direction: SHARED_DIRECTION, buffers },
				]);
			})();
		}

		return bootPromise;
	};

	const models = [SHARED_DIRECTION];

	const translate = async (texts: { text: string; html: boolean }[]) => {
		const response = await engine.translate({ models, texts });

		return response.map((result) => result.target.text);
	};

	afterAll(async () => {
		await engine.dispose();
	});

	test('Accepts an empty string inside a non-empty batch', async () => {
		await boot();

		const results = await translate([
			{ text: '', html: false },
			{ text: 'Hello world', html: false },
		]);

		expect(results).toHaveLength(2);
		results.forEach((text) => expect(typeof text).toBe('string'));
	});

	test('Survives html mode with markup input', async () => {
		await boot();

		// Assertion level intentionally minimal: the goal is discovering crashes
		// or hangs in the html pipeline, not pinning exact markup semantics.
		const results = await translate([{ text: 'Hello <b>world</b>', html: true }]);

		expect(results[0]).toEqual(expect.any(String));
		expect(results[0].length).toBeGreaterThan(0);
	});

	test('Handles CJK and emoji sources deterministically', async () => {
		await boot();

		const batch = [
			{ text: '你好，世界', html: false },
			{ text: '🚀 launch now', html: false },
		];

		const first = await translate(batch);
		const second = await translate(batch);

		expect(first).toHaveLength(2);
		first.forEach((text) => expect(text.length).toBeGreaterThan(0));
		expect(second).toEqual(first);
	});

	test('Chunks very long sources without failing', async () => {
		await boot();

		// ~300 words: comfortably past the max-length-break segmentation seam.
		const results = await translate([
			{ text: 'Hello world. '.repeat(150), html: false },
		]);

		expect(results[0].length).toBeGreaterThan(0);
	});
});

describe('BergamotEngine quality scores option', () => {
	test('Resolves gracefully without a loaded quality model', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const buffers = await modelProvider.getModel(SHARED_DIRECTION);

		// Self-guarding premise: if the registry hands us a QE-bearing model
		// this test would silently mis-test, so fail loudly instead.
		expect(buffers.qualityModel).toBeNull();

		await engine.loadTranslationModels([{ direction: SHARED_DIRECTION, buffers }]);

		const results = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false, qualityScores: true }],
		});

		expect(results).toHaveLength(1);
		expect(typeof results[0].target.text).toBe('string');
		expect(results[0].target.text.length).toBeGreaterThan(0);
	});
});

describe('BergamotEngine option validation', () => {
	test('Initializes and translates correctly with a NaN cacheSize', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		// Math.max(NaN, 0) stays NaN and flows into the WASM constructor; a
		// legal-typed option must never brick initialization or translation.
		await engine.initialize({ cacheSize: Number.NaN });

		await engine.loadTranslationModels([
			{
				direction: SHARED_DIRECTION,
				buffers: await modelProvider.getModel(SHARED_DIRECTION),
			},
		]);

		const results = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(results[0].target.text).toMatch(/[\u0400-\u04FF]/);
	});
});

describe('BergamotEngine request validation', () => {
	test('Rejects requests naming more than two translation models', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		// A structurally coherent pivot pair (both confirmed present in the
		// Mozilla registry), so today's silent truncation surfaces as a
		// successful-but-wrong result instead of an incidental WASM error.
		const first = { from: 'en', to: 'ru' };
		const second = { from: 'ru', to: 'en' };

		await engine.loadTranslationModels([
			{ direction: first, buffers: await modelProvider.getModel(first) },
			{ direction: second, buffers: await modelProvider.getModel(second) },
		]);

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
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const direction = { from: 'en', to: 'ru' };

		await engine.loadTranslationModels([
			{
				direction,
				buffers: await modelProvider.getModel(direction),
			},
		]);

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
