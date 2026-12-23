import { BergamotWebWorkerEngine } from './BergamotWebWorkerEngine';

class FakeWorker extends EventTarget {
	public readonly postMessage = vi.fn();
	public readonly terminate = vi.fn();

	public emitError(message: string): void {
		const event = new Event('error');

		Object.defineProperty(event, 'message', { value: message });
		this.dispatchEvent(event);
	}

	public emitMessageError(): void {
		this.dispatchEvent(new Event('messageerror'));
	}
}

const asWorker = (fake: FakeWorker): Worker => fake as unknown as Worker;

describe('BergamotWebWorkerEngine failure handling', () => {
	test('Rejects when createWorker factory throws', async () => {
		const engine = new BergamotWebWorkerEngine(() => {
			throw new Error('CSP blocked');
		});

		await expect(engine.initialize()).rejects.toThrow(
			/worker setup failed.*CSP blocked/i,
		);
		await expect(engine.dispose()).resolves.toBeUndefined();
	});

	test('Rejects a missing createWorker factory', async () => {
		const engine = new BergamotWebWorkerEngine(undefined as unknown as () => Worker);

		await expect(engine.initialize()).rejects.toThrow(
			/requires a createWorker factory/i,
		);
	});

	test('Rejects when createWorker returns an invalid worker object', async () => {
		const engine = new BergamotWebWorkerEngine(() => ({}) as unknown as Worker);

		await expect(engine.initialize()).rejects.toThrow(/worker setup failed/i);
	});

	test('Rejects when the worker emits an error during initialization', async () => {
		const fake = new FakeWorker();
		const engine = new BergamotWebWorkerEngine(() => asWorker(fake), {
			timeoutMs: 1_000,
		});
		onTestFinished(() => engine.dispose());

		const initialization = engine.initialize();

		fake.emitError('worker crashed');

		await expect(initialization).rejects.toThrow(/worker error: worker crashed/i);
		expect(fake.terminate).toHaveBeenCalledOnce();
		expect(() => engine.hasTranslationModel({ from: 'en', to: 'ru' })).toThrow(
			/not initialized/i,
		);
	});

	test('Rejects when the worker emits a message error', async () => {
		const fake = new FakeWorker();
		const engine = new BergamotWebWorkerEngine(() => asWorker(fake), {
			timeoutMs: 1_000,
		});
		onTestFinished(() => engine.dispose());

		const initialization = engine.initialize();

		fake.emitMessageError();

		await expect(initialization).rejects.toThrow(/message error/i);
		expect(fake.terminate).toHaveBeenCalledOnce();
	});

	test('Rejects a silent worker after timeoutMs and terminates it', async () => {
		const fake = new FakeWorker();
		const engine = new BergamotWebWorkerEngine(() => asWorker(fake), {
			timeoutMs: 30,
		});
		onTestFinished(() => engine.dispose());

		await expect(engine.initialize()).rejects.toThrow(/timed out after 30ms/i);
		expect(fake.terminate).toHaveBeenCalledOnce();

		await expect(engine.dispose()).resolves.toBeUndefined();
		await expect(engine.dispose()).resolves.toBeUndefined();
		expect(fake.terminate).toHaveBeenCalledOnce();
	});
});
