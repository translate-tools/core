import { BergamotNodeTranslator } from './BergamotNodeTranslator';
import { BergamotEngine } from './engine/BergamotEngine';
import { IBergamotModelProvider } from './model/types';

describe('BergamotNodeTranslator', () => {
	test('Creates a translator with defaults', () => {
		const translator = new BergamotNodeTranslator();
		onTestFinished(() => translator.dispose());

		expect(translator).toBeInstanceOf(BergamotNodeTranslator);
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

		const translator = new BergamotNodeTranslator({
			engine: new BergamotEngine(),
			modelProvider,
		});
		onTestFinished(() => translator.dispose());

		expect(await translator.getAvailableLanguages()).toEqual(['en', 'fr', 'ru']);
	});
});
