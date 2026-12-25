import { Worker } from 'node:worker_threads';

import { createTestNodeWorker } from '../../__tests__/nodeWorker';
import { TranslationDirection } from '../../types';

import { BergamotNodeWorkerEngine } from './BergamotNodeWorkerEngine';

vi.setConfig({
	// Real worker boot is the only slow operation in this failure suite.
	testTimeout: 60_000,
	restoreMocks: true,
});

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };

describe('BergamotNodeWorkerEngine failure handling', () => {
	test('Rejects when createWorker factory throws', async () => {
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () => {
				throw new Error('spawn denied');
			},
		});

		await expect(engine.initialize()).rejects.toThrow(
			/worker setup failed.*spawn denied/i,
		);
		await expect(engine.dispose()).resolves.toBeUndefined();
	});

	test('Rejects an invalid createWorker factory', async () => {
		const engine = new BergamotNodeWorkerEngine({
			createWorker: null as unknown as () => Worker,
		});

		await expect(engine.initialize()).rejects.toThrow(
			/createWorker option must be a function/i,
		);
	});

	test('Rejects when createWorker returns an invalid worker object', async () => {
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () => ({}) as Worker,
		});

		await expect(engine.initialize()).rejects.toThrow(/worker setup failed/i);
	});

	test('Rejects when the default worker entry cannot start', async () => {
		const engine = new BergamotNodeWorkerEngine();

		await expect(engine.initialize()).rejects.toThrow(/worker/i);
		await expect(engine.dispose()).resolves.toBeUndefined();
	});

	test('Rejects when the worker script throws during startup', async () => {
		const terminateSpy = vi.spyOn(Worker.prototype, 'terminate');
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () =>
				new Worker("throw new Error('worker boom')", { eval: true }),
		});

		await expect(engine.initialize()).rejects.toThrow(/worker boom/);
		expect(terminateSpy).toHaveBeenCalledOnce();
	});

	test('Rejects when the worker exits before exposing the engine', async () => {
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () => new Worker('process.exit(7)', { eval: true }),
		});

		await expect(engine.initialize()).rejects.toThrow(/exit.*7|code 7/i);
	});

	test('Rejects and terminates a silent worker after timeoutMs', async () => {
		const terminateSpy = vi.spyOn(Worker.prototype, 'terminate');
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () => new Worker('setInterval(() => {}, 1000)', { eval: true }),
			timeoutMs: 50,
		});

		await expect(engine.initialize()).rejects.toThrow(/timed out after 50ms/i);
		expect(terminateSpy).toHaveBeenCalledOnce();
	});

	test('Rejects pending RPC when a running worker fails', async () => {
		const terminateSpy = vi.spyOn(Worker.prototype, 'terminate');
		let worker: Worker | null = null;
		const engine = new BergamotNodeWorkerEngine({
			createWorker: () => {
				worker = createTestNodeWorker();

				return worker;
			},
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		expect(worker).not.toBeNull();

		const pending = engine.hasTranslationModel(EN_RU);

		(worker as unknown as Worker).emit('error', new Error('wire cut'));

		await expect(pending).rejects.toThrow(/wire cut/);
		expect(() => engine.hasTranslationModel(EN_RU)).toThrow(/not initialized/i);
		await expect(engine.dispose()).resolves.toBeUndefined();
		expect(terminateSpy).toHaveBeenCalledOnce();
	});
});
