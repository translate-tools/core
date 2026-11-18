import { BaseTranslator, TranslatorOptions } from '../../BaseTranslator';
import { BergamotEngine } from './BergamotEngine';
import { ModelRepository } from './ModelRepository';
import { BrowserModelCache, ModelCache, NodeModelCache } from './runtime/ModelCache';
import {
	BrowserModelPlatform,
	isBrowserRuntime,
	ModelPlatform,
	NodeModelPlatform,
} from './runtime/ModelPlatform';
import {
	BrowserBergamotModuleLoader,
	BergamotModuleLoader,
	NodeBergamotModuleLoader,
} from './runtime/WasmModuleLoader';

export type BergamotDependencies = {
	moduleLoader: BergamotModuleLoader;
	modelPlatform: ModelPlatform;
	modelCache: ModelCache;
};

const defaultBrowserDependencies: BergamotDependencies = {
	moduleLoader: new BrowserBergamotModuleLoader(),
	modelPlatform: new BrowserModelPlatform(),
	modelCache: new BrowserModelCache(),
};
const defaultNodeDependencies: BergamotDependencies = {
	moduleLoader: new NodeBergamotModuleLoader(),
	modelPlatform: new NodeModelPlatform(),
	modelCache: new NodeModelCache(),
};

export type BergamotTranslatorOptions = TranslatorOptions<{
	dependencies?: Partial<BergamotDependencies>;
	registryUrl?: string;
	pivotLanguage?: string;
	downloadTimeout?: number;
	cacheSize?: number;
	glueUrl?: string | URL;
	wasmUrl?: string | URL;
	modelCache?: ModelCache;
	modelPlatform?: ModelPlatform;
	moduleLoader?: BergamotModuleLoader;
}>;

export function createBergamotDependencies(
	overrides: Partial<BergamotDependencies> = {},
): BergamotDependencies {
	const browser = isBrowserRuntime();
	const defaults = browser ? defaultBrowserDependencies : defaultNodeDependencies;
	return {
		moduleLoader: overrides.moduleLoader ?? defaults.moduleLoader,
		modelPlatform: overrides.modelPlatform ?? defaults.modelPlatform,
		modelCache: overrides.modelCache ?? defaults.modelCache,
	};
}

export class BergamotTranslator extends BaseTranslator {
	public static readonly translatorName = 'BergamotTranslator';

	private readonly engine: BergamotEngine;
	private readonly repository: ModelRepository;

	public static isRequiredKey() {
		return false;
	}

	public static isSupportedAutoFrom() {
		return false;
	}

	public static getSupportedLanguages() {
		return ['bg', 'en', 'fr', 'it', 'pt', 'ru', 'uk'];
	}

	constructor(options: BergamotTranslatorOptions = {}) {
		super(options);
		const dependencies = createBergamotDependencies({
			moduleLoader: options.moduleLoader ?? options.dependencies?.moduleLoader,
			modelPlatform: options.modelPlatform ?? options.dependencies?.modelPlatform,
			modelCache:
				options.modelCache ??
				options.dependencies?.modelCache ??
				undefined,
		});
		this.engine = new BergamotEngine(dependencies.moduleLoader, {
			cacheSize: options.cacheSize,
			glueUrl: options.glueUrl,
			wasmUrl: options.wasmUrl,
		});
		this.repository = new ModelRepository(
			dependencies.modelPlatform,
			dependencies.modelCache,
			{
				registryUrl: options.registryUrl,
				pivotLanguage: options.pivotLanguage,
				downloadTimeout: options.downloadTimeout,
			},
		);
	}

	public getLengthLimit() {
		return 5000;
	}

	public getRequestsTimeout() {
		return 0;
	}

	public async translate(text: string, from: string, to: string) {
		const [translation] = await this.translateBatch([text], from, to);
		if (translation === null || translation === undefined) {
			throw new Error('Bergamot did not return a translation');
		}
		return translation;
	}

	public async translateBatch(text: string[], from: string, to: string) {
		if (text.length === 0) return [];
		if (from === to) return text;
		await this.engine.initialize();
		const models = await this.repository.getModels({ from, to });
		await Promise.all(
			models.map(async ({ from: modelFrom, to: modelTo }) => {
				const direction = { from: modelFrom, to: modelTo };
				if (!this.engine.hasTranslationModel(direction)) {
					const buffers = await this.repository.getTranslationModel(direction);
					if (!this.engine.hasTranslationModel(direction)) {
						await this.engine.loadTranslationModel(direction, buffers);
					}
				}
			}),
		);
		const responses = this.engine.translate({
			models,
			texts: text.map((value) => ({ text: value, html: false })),
		});
		return responses.map(({ target }) => target.text);
	}

	public delete() {
		this.engine.delete();
	}
}