import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	BergamotCachedModelProvider,
	BergamotMemoryModelStorage,
	BergamotRegistryModelProvider,
} from '.';
import { BergamotBrowserTranslator, BergamotIndexedDBModelStorage } from './browser';

const EN_RU = { from: 'en', to: 'ru' };

const modelProvider = new BergamotCachedModelProvider(
	new BergamotRegistryModelProvider(),
	new BergamotMemoryModelStorage(),
);

const deleteDatabase = (databaseName: string): Promise<void> =>
	new Promise((resolve, reject) => {
		const request = indexedDB.deleteDatabase(databaseName);

		request.onsuccess = () => resolve();
		request.onerror = () => reject(request.error);
		request.onblocked = () =>
			reject(new Error(`Deleting "${databaseName}" was blocked`));
	});

beforeAll(() => modelProvider.getModel(EN_RU), 180_000);

describe('BergamotBrowserTranslator', () => {
	test('Translates using an explicitly created Web Worker', async () => {
		const translator = new BergamotBrowserTranslator({
			worker: new Worker(
				new URL('./engine/worker/bergamot.web-worker.ts', import.meta.url),
				{ type: 'module' },
			),
			wasmUrl,
			modelProvider,
		});
		onTestFinished(() => translator.dispose());

		const translation = await translator.translate('Hello world', 'en', 'ru');

		expect(typeof translation).toBe('string');
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});

	test('Persists models in an injected IndexedDB storage', async () => {
		const databaseName = `anylang-browser-translator-test-${crypto.randomUUID()}`;
		const buffers = await modelProvider.getModel(EN_RU);
		const storage = new BergamotIndexedDBModelStorage(databaseName);
		await storage.set(EN_RU, buffers);
		onTestFinished(() => deleteDatabase(databaseName));

		const getSpy = vi.spyOn(BergamotIndexedDBModelStorage.prototype, 'get');
		onTestFinished(() => getSpy.mockRestore());

		const translator = new BergamotBrowserTranslator({
			modelStorage: storage,
			worker: new Worker(
				new URL('./engine/worker/bergamot.web-worker.ts', import.meta.url),
				{ type: 'module' },
			),
			wasmUrl,
		});
		onTestFinished(() => translator.dispose());

		const translation = await translator.translate('Hello world', 'en', 'ru');

		expect(getSpy).toHaveBeenCalledWith(EN_RU);
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		expect(await storage.has(EN_RU)).toBe(true);
	});
});
