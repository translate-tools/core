/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { LanguagesDirection, ModelBuffers } from './types';
import { YAML } from './utils/YAML';
import {
	BergamotModule,
	BergamotModuleLoader,
	BergamotModuleLoaderOptions,
} from './runtime/WasmModuleLoader';

type NativeBergamotModule = BergamotModule & {
	BlockingService: new (options: { cacheSize: number }) => any;
	AlignedMemory: new (byteLength: number, alignment: number) => any;
	AlignedMemoryList: new () => any;
	TranslationModel: new (
		config: string,
		model: any,
		shortlist: any,
		vocabs: any,
		qualityModel: any,
	) => any;
	VectorString: new () => any;
	VectorResponseOptions: new () => any;
};

export type BergamotEngineOptions = BergamotModuleLoaderOptions & {
	cacheSize?: number;
};

export class BergamotEngine {
	private modulePromise?: Promise<NativeBergamotModule>;
	private module?: NativeBergamotModule;
	private service?: any;
	private readonly models = new Map<string, any>();
	private readonly modelPromises = new Map<string, Promise<void>>();

	constructor(
		private readonly loader: BergamotModuleLoader,
		private readonly options: BergamotEngineOptions = {},
	) {}

	private getModelKey({ from, to }: LanguagesDirection) {
		return JSON.stringify({ from, to });
	}

	public async initialize() {
		if (!this.modulePromise) {
			this.modulePromise = this.loader
				.load(this.options)
				.then((module) => {
					this.module = module as NativeBergamotModule;
					this.service = new this.module.BlockingService({
						cacheSize: Math.max(this.options.cacheSize ?? 0, 0),
					});
					return this.module;
				})
				.catch((error: unknown) => {
					this.modulePromise = undefined;
					throw error;
				});
		}
		await this.modulePromise;
	}

	public hasTranslationModel({ from, to }: LanguagesDirection) {
		return this.models.has(this.getModelKey({ from, to }));
	}

	public loadTranslationModel(direction: LanguagesDirection, buffers: ModelBuffers) {
		const key = this.getModelKey(direction);
		if (this.models.has(key)) return Promise.resolve();
		let promise = this.modelPromises.get(key);
		if (!promise) {
			promise = this.createTranslationModel(direction, buffers);
			this.modelPromises.set(key, promise);
			promise.catch(() => this.modelPromises.delete(key));
		}
		return promise;
	}

	private async createTranslationModel(direction: LanguagesDirection, buffers: ModelBuffers) {
		await this.initialize();
		const module = this.module;
		if (!module) throw new Error('Bergamot WASM module is not initialized');

		const uniqueVocabs = buffers.vocabs.filter(
			(vocab, index, vocabs) => !vocabs.slice(0, index).includes(vocab),
		);
		const modelMemory = this.prepareAlignedMemory(buffers.model, 256);
		const shortlistMemory = this.prepareAlignedMemory(buffers.shortlist, 64);
		const qualityMemory = buffers.qualityModel
			? this.prepareAlignedMemory(buffers.qualityModel, 64)
			: null;
		const vocabMemory = uniqueVocabs.map((vocab) => this.prepareAlignedMemory(vocab, 64));
		const vocabs = new module.AlignedMemoryList();
		vocabMemory.forEach((vocab) => vocabs.push_back(vocab));

		const config = YAML.parse(`
            beam-size: 1
            normalize: 1.0
            word-penalty: 0
            cpu-threads: 0
            gemm-precision: int8shiftAlphaAll
            skip-cost: true
        `);
		Object.assign(
			config,
			YAML.parse(`
            alignment: soft
            quiet: true
            quiet-translation: true
            max-length-break: 128
            mini-batch-words: 1024
            workspace: 128
            max-length-factor: 2.0
        `),
		);
		if (buffers.config) Object.assign(config, buffers.config);
		if (config['gemm-precision'] === 'int8') config['gemm-precision'] = 'int8shiftAll';

		this.models.set(
			this.getModelKey(direction),
			new module.TranslationModel(
				YAML.stringify(config),
				modelMemory,
				shortlistMemory,
				vocabs,
				qualityMemory,
			),
		);
	}

	public translate({
		models,
		texts,
	}: {
		models: LanguagesDirection[];
		texts: { text: string; html: boolean; qualityScores?: boolean }[];
	}) {
		if (!this.module || !this.service) {
			throw new Error('Bergamot engine must be initialized before translation');
		}
		const input = new this.module.VectorString();
		const options = new this.module.VectorResponseOptions();
		let responses: any;
		try {
			texts.forEach(({ text }) => input.push_back(text));
			texts.forEach(({ html, qualityScores }) =>
				options.push_back({ alignment: false, html, qualityScores }),
			);
			const modelInstances = models.map((direction) => {
				const model = this.models.get(this.getModelKey(direction));
				if (!model) {
					throw new Error(`Translation model ${direction.from}->${direction.to} is not loaded`);
				}
				return model;
			});
			responses =
				modelInstances.length > 1
					? this.service.translateViaPivoting(...modelInstances, input, options)
					: this.service.translate(modelInstances[0], input, options);
			return texts.map((_, index) => ({
				target: { text: responses.get(index).getTranslatedText() as string },
			}));
		} finally {
			input.delete();
			options.delete();
			responses?.delete();
		}
	}

	public delete() {
		for (const model of this.models.values()) model.delete();
		this.models.clear();
		this.modelPromises.clear();
	}

	private prepareAlignedMemory(buffer: ArrayBuffer, alignment: number) {
		if (!this.module) throw new Error('Bergamot WASM module is not initialized');
		const bytes = new Int8Array(buffer);
		const memory = new this.module.AlignedMemory(bytes.byteLength, alignment);
		memory.getByteArrayView().set(bytes);
		return memory;
	}
}