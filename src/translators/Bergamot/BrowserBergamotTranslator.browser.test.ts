import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	CachedBergamotModelProvider,
	MemoryModelStorage,
	RegistryBergamotModelProvider,
} from '.';
import { BrowserBergamotTranslator } from './browser';

const modelProvider = new CachedBergamotModelProvider(
	new RegistryBergamotModelProvider(),
	new MemoryModelStorage(),
);

beforeAll(() => modelProvider.getModel({ from: 'en', to: 'ru' }), 180_000);

describe('BrowserBergamotTranslator', () => {
	test('Translates using an explicitly created Web Worker', async () => {
		const translator = new BrowserBergamotTranslator({
			worker: new Worker(
				new URL('./engine/worker/bergamot.worker.ts', import.meta.url),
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
});
