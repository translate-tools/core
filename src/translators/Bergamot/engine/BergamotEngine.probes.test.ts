import { createCachedTestBergamotTranslator } from '../__tests__/testUtils';

/**
 * Engine-focused attack probes against the real WASM engine: public API only,
 * no mocks. Targets catalogue items whose black-box status was open: skipped
 * failure-path cleanup (#3), unbounded re-initialization growth (#5), untested
 * input shapes, and translation-cache consistency after model swaps. A green
 * run freezes the behavior as a guarantee; a red run identifies a defect.
 *
 * Describe order matters: the failure-path probe must run BEFORE the re-init
 * hammer, whose orphaned instances raise the WASM heap high-water mark that
 * could otherwise absorb (and mask) the failure-path leak signal.
 */

describe('BergamotEngine failure-path cleanup', () => {
	// Known limitation, stated openly: the throw is triggered through the
	// documented rejection path (translating an unloaded direction). The
	// invariant under test is that rejected calls never accumulate unfreed
	// WASM vectors. Current contract: synchronous throw; the counter below
	// proves the trigger fired on every iteration.
	const ITERATIONS = 5000;
	const TEXTS_PER_CALL = 50;
	const STABLE_RSS_DELTA_BYTES = 24 * 1024 * 1024;

	const LONG_TEXT = 'lorem ipsum dolor sit amet consectetur '.repeat(8);

	test('Rejected translate calls release every temporary allocation', async () => {
		const { engine } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			const missing = { from: 'zz', to: 'qq' };
			const texts = Array.from({ length: TEXTS_PER_CALL }, () => ({
				text: LONG_TEXT,
				html: false,
			}));

			const rssBefore = process.memoryUsage().rss;
			let thrown = 0;

			for (let i = 0; i < ITERATIONS; i += 1) {
				try {
					engine.translate({ models: [missing], texts });
				} catch {
					thrown += 1;
				}
			}

			expect(thrown).toBe(ITERATIONS);
			expect(process.memoryUsage().rss - rssBefore).toBeLessThan(
				STABLE_RSS_DELTA_BYTES,
			);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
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

const SHARED_DIRECTION = { from: 'en', to: 'ru' };

describe('BergamotEngine input boundaries', () => {
	// One shared engine for the whole battery: wasm init and model download are
	// paid once through a memoized boot running inside the first test's timeout.
	const { engine, modelProvider } = createCachedTestBergamotTranslator();

	let bootPromise: Promise<void> | null = null;

	const boot = (): Promise<void> => {
		if (!bootPromise) {
			bootPromise = (async () => {
				await engine.initialize();

				const buffers = await modelProvider.getModel(SHARED_DIRECTION);

				await engine.loadTranslationModel(SHARED_DIRECTION, buffers);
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

describe('BergamotEngine translation-cache consistency', () => {
	// Hypothesis under attack: with cacheSize > 0, BlockingService could serve
	// results computed against a FREED model after swapping models under an
	// unchanged input. Cyrillic-script assertions detect stale serving without
	// needing an external oracle: the swapped-in tr->en output must stay Latin.
	const INPUT = 'Hello world';
	const CYRILLIC = /[\u0400-\u04FF]/;

	test('Never serves stale results after swapping models', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize({ cacheSize: 64 });

			const russian = { from: 'en', to: 'ru' };
			const english = { from: 'tr', to: 'en' };

			await engine.loadTranslationModel(
				russian,
				await modelProvider.getModel(russian),
			);

			const [firstRun] = await engine.translate({
				models: [russian],
				texts: [{ text: INPUT, html: false }],
			});

			// Sanity premise: the en->ru model must actually produce Cyrillic,
			// otherwise the whole experiment proves nothing.
			expect(firstRun.target.text).toMatch(CYRILLIC);

			await engine.freeTranslationModel(russian);
			await engine.loadTranslationModel(
				english,
				await modelProvider.getModel(english),
			);

			const secondRun = await engine.translate({
				models: [english],
				texts: [{ text: INPUT, html: false }],
			});
			const thirdRun = await engine.translate({
				models: [english],
				texts: [{ text: INPUT, html: false }],
			});

			// Stale serving would replay the Cyrillic result under the new model.
			expect(thirdRun[0].target.text).not.toMatch(CYRILLIC);
			expect(thirdRun[0].target.text).toBe(secondRun[0].target.text);
		} finally {
			await engine.dispose();
		}
	}, 180_000);
});

describe('BergamotEngine loaded-model buffer independence', () => {
	test('Zeroing source buffers never changes loaded-model output', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			const buffers = await modelProvider.getModel(SHARED_DIRECTION);

			await engine.loadTranslationModel(SHARED_DIRECTION, buffers);

			const baseline = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});

			// Load must copy, not alias: destroy every source byte and demand the
			// already-loaded model still translates identically.
			const zeroFill = (buffer: ArrayBuffer | null) => {
				if (buffer !== null) {
					new Uint8Array(buffer).fill(0);
				}
			};

			zeroFill(buffers.model);
			zeroFill(buffers.shortlist);
			buffers.vocabs.forEach(zeroFill);
			zeroFill(buffers.qualityModel);

			const afterZeroing = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});

			expect(afterZeroing).toEqual(baseline);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
});

describe('BergamotEngine multibyte chunking stress', () => {
	test('Chunks CJK-dense text deterministically past seams', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			await engine.loadTranslationModel(
				SHARED_DIRECTION,
				await modelProvider.getModel(SHARED_DIRECTION),
			);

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
		} finally {
			await engine.dispose();
		}
	}, 180_000);
});

describe('BergamotEngine quality scores option', () => {
	test('Resolves gracefully without a loaded quality model', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			const buffers = await modelProvider.getModel(SHARED_DIRECTION);

			// Self-guarding premise: if the registry hands us a QE-bearing model
			// this test would silently mis-test, so fail loudly instead.
			expect(buffers.qualityModel).toBeNull();

			await engine.loadTranslationModel(SHARED_DIRECTION, buffers);

			const results = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false, qualityScores: true }],
			});

			expect(results).toHaveLength(1);
			expect(typeof results[0].target.text).toBe('string');
			expect(results[0].target.text.length).toBeGreaterThan(0);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
});

describe('BergamotEngine degenerate route arrays', () => {
	test('Survives self-pivoting routes and stays healthy afterwards', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			await engine.initialize();

			await engine.loadTranslationModel(
				SHARED_DIRECTION,
				await modelProvider.getModel(SHARED_DIRECTION),
			);

			// Outcome deliberately tolerated (resolved garbage or clean rejection):
			// route semantics are undecided, but the engine must survive either.
			try {
				await engine.translate({
					models: [SHARED_DIRECTION, SHARED_DIRECTION],
					texts: [{ text: 'Hello world', html: false }],
				});
			} catch {
				// Rejection is an acceptable outcome for now.
			}

			// Frozen invariant: a normal translate afterwards still yields Russian.
			const recovery = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});

			expect(recovery[0].target.text).toMatch(/[\u0400-\u04FF]/);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
});

describe('BergamotEngine option validation', () => {
	test('Initializes and translates correctly with a NaN cacheSize', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			// Math.max(NaN, 0) stays NaN and flows into the WASM constructor; a
			// legal-typed option must never brick initialization or translation.
			await engine.initialize({ cacheSize: Number.NaN });

			await engine.loadTranslationModel(
				SHARED_DIRECTION,
				await modelProvider.getModel(SHARED_DIRECTION),
			);

			const results = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});

			expect(results[0].target.text).toMatch(/[\u0400-\u04FF]/);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
});

describe('BergamotEngine concurrent initialization', () => {
	test('Handles parallel initialize calls with consistent post-state', async () => {
		const { engine, modelProvider } = createCachedTestBergamotTranslator();

		try {
			const settled = await Promise.allSettled([
				engine.initialize(),
				engine.initialize(),
			]);

			// Whichever generation wins, neither call may reject nor leave the
			// engine unusable afterwards.
			settled.forEach((result) => expect(result.status).toBe('fulfilled'));

			await engine.loadTranslationModel(
				SHARED_DIRECTION,
				await modelProvider.getModel(SHARED_DIRECTION),
			);

			const results = await engine.translate({
				models: [SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});

			expect(results[0].target.text).toMatch(/[\u0400-\u04FF]/);
		} finally {
			await engine.dispose();
		}
	}, 120_000);
});
