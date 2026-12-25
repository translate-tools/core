import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	BergamotCachedModelProvider,
	BergamotEngine,
	BergamotMemoryModelStorage,
	BergamotRegistryModelProvider,
	BergamotTranslator,
} from '.';

const modelProvider = new BergamotCachedModelProvider(
	new BergamotRegistryModelProvider(),
	new BergamotMemoryModelStorage(),
);

beforeAll(() => modelProvider.getModel({ from: 'en', to: 'ru' }), 180_000);

describe('BergamotTranslator (Browser)', () => {
	test('Translates in browser main thread using BergamotEngine', async () => {
		const engine = new BergamotEngine();
		const translator = new BergamotTranslator(engine, {
			modelProvider,
			engineOptions: { wasmUrl },
		});
		onTestFinished(() => translator.dispose());

		const translation = await translator.translate('Hello world', 'en', 'ru');

		expect(typeof translation).toBe('string');
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});
});
