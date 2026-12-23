import { BergamotEngine } from './engine/BergamotEngine';
import { IBergamotModelProvider } from './model/types';
import { NodeBergamotTranslator } from './NodeBergamotTranslator';

describe('NodeBergamotTranslator', () => {
	test('Creates a translator with defaults', () => {
		const translator = new NodeBergamotTranslator();
		onTestFinished(() => translator.dispose());

		expect(translator).toBeInstanceOf(NodeBergamotTranslator);
	});

	test('Uses injected engine and model provider', async () => {
		const modelProvider: IBergamotModelProvider = {
			getAvailableModels: async () => [
				{ from: 'en', to: 'ru' },
				{ from: 'fr', to: 'en' },
			],
			getModel: async () => {
				throw new Error('unused in this test');
			},
		};

		const translator = new NodeBergamotTranslator({
			engine: new BergamotEngine(),
			modelProvider,
		});
		onTestFinished(() => translator.dispose());

		expect(await translator.getAvailableLanguages()).toEqual(['en', 'fr', 'ru']);
	});
});
