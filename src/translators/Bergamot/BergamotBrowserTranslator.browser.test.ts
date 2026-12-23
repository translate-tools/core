import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	BergamotCachedModelProvider,
	BergamotMemoryModelStorage,
	BergamotRegistryModelProvider,
} from '.';
import { BergamotBrowserTranslator } from './browser';

const modelProvider = new BergamotCachedModelProvider(
	new BergamotRegistryModelProvider(),
	new BergamotMemoryModelStorage(),
);

beforeAll(() => modelProvider.getModel({ from: 'en', to: 'ru' }), 180_000);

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
});
