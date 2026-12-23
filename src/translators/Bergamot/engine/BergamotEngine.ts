import type {
	BergamotAlignedMemory,
	BergamotBlockingService,
	BergamotEmscriptenModule,
	BergamotWasmTranslationModel,
} from '@anylang/bergamot-wasm';

import { ModelBuffers, TranslationDirection } from '../types';
import { buildMarianConfig } from './modelConfig';
import {
	BergamotEngineDependencies,
	BergamotEngineOptions,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	BergamotWasmModuleLoader,
	IBergamotEngine,
} from './types';
import { loadBergamotWasmModule } from './wasmLoader';
import { YAML } from './YAML';

/**
 * In-process Bergamot WASM engine that works in both Node.js and browsers.
 */
export class BergamotEngine implements IBergamotEngine {
	private readonly wasmModuleLoader: BergamotWasmModuleLoader;
	private models = new Map<string, BergamotWasmTranslationModel>();
	private module: BergamotEmscriptenModule | null = null;
	private service: BergamotBlockingService | null = null;

	constructor(dependencies: BergamotEngineDependencies = {}) {
		this.wasmModuleLoader = dependencies.wasmModuleLoader ?? loadBergamotWasmModule;
	}

	public async initialize(options?: BergamotEngineOptions): Promise<void> {
		const nextOptions = options ?? {};
		const module = await this.wasmModuleLoader(nextOptions);
		const service = new module.BlockingService({
			cacheSize: Math.max(nextOptions.cacheSize ?? 0, 0),
		});

		const previousModels = [...this.models.values()];
		const previousService = this.service;

		this.models = new Map();
		this.module = module;
		this.service = service;

		// Dispose the superseded generation after the swap. Concurrent
		// initialize() calls each dispose whichever generation is current when
		// they complete, so the final surviving generation stays intact.
		for (const model of previousModels) {
			model.delete();
		}
		previousService?.delete();
	}

	public hasTranslationModel({ from, to }: TranslationDirection): Promise<boolean> {
		const key = JSON.stringify({ from, to });
		return Promise.resolve(this.models.has(key));
	}

	public loadTranslationModel(
		{ from, to }: TranslationDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		const wasmModule = this.getInitializedModule();

		const modelMemory = this.prepareAlignedMemoryFromBuffer(buffers.model, 256);
		const shortlistMemory = this.prepareAlignedMemoryFromBuffer(
			buffers.shortlist,
			64,
		);
		const qualityModel = buffers.qualityModel
			? this.prepareAlignedMemoryFromBuffer(buffers.qualityModel, 64)
			: null;
		// Vocab count and multiplicity are decided upstream by registry providers
		// (part names); buffers pass through to WASM unchanged.
		const vocabMemory = buffers.vocabs.map((vocab) =>
			this.prepareAlignedMemoryFromBuffer(vocab, 64),
		);

		const vocabs = new wasmModule.AlignedMemoryList();
		vocabMemory.forEach((vocab) => {
			vocabs.push_back(vocab);
		});

		const modelConfig = buildMarianConfig(buffers);

		const key = JSON.stringify({ from, to });

		const model = new wasmModule.TranslationModel(
			YAML.stringify(modelConfig),
			modelMemory,
			shortlistMemory,
			vocabs,
			qualityModel,
		);

		// Construct first so a failed creation leaves the previous model intact;
		// then free the replaced handle — Map.set would otherwise leak it silently.
		const previous = this.models.get(key);

		if (previous) {
			previous.delete();
		}

		this.models.set(key, model);

		return Promise.resolve();
	}

	public freeTranslationModel({ from, to }: TranslationDirection): Promise<void> {
		const key = JSON.stringify({ from, to });
		const model = this.models.get(key);
		if (!model) {
			return Promise.resolve();
		}

		this.models.delete(key);
		model.delete();
		return Promise.resolve();
	}

	public translate({
		models,
		texts,
	}: BergamotTranslateRequest): Promise<BergamotTranslateResult[]> {
		// Rejecting (rather than throwing synchronously) preserves the promise
		// contract; extra legs beyond two models were previously dropped silently.
		if (models.length > 2) {
			return Promise.reject(
				new Error(
					'At most two translation models are supported: direct or single pivot',
				),
			);
		}

		const wasmModule = this.getInitializedModule();
		const service = this.getInitializedService();

		const input = new wasmModule.VectorString();
		texts.forEach(({ text }) => {
			input.push_back(text);
		});

		const options = new wasmModule.VectorResponseOptions();
		texts.forEach(({ html, qualityScores }) => {
			options.push_back({ alignment: false, html, qualityScores });
		});

		let responses: ReturnType<BergamotBlockingService['translate']> | null = null;

		try {
			const translationModels = models.map(({ from, to }) => {
				const key = JSON.stringify({ from, to });
				const model = this.models.get(key);
				if (!model) {
					throw new Error(`Translation model "${from}->${to}" is not loaded`);
				}
				return model;
			});

			const vectorResponse =
				translationModels.length > 1
					? service.translateViaPivoting(
							translationModels[0],
							translationModels[1],
							input,
							options,
						)
					: service.translate(translationModels[0], input, options);

			// Held in outer scope so the finally block can release it on any path.
			responses = vectorResponse;

			const translations = texts.map((_, i) => ({
				target: {
					text: vectorResponse.get(i).getTranslatedText(),
				},
			}));

			return Promise.resolve(translations);
		} finally {
			// Single ownership point: every temporary vector is released exactly
			// once, whether the call succeeds or throws midway.
			input.delete();
			options.delete();
			responses?.delete();
		}
	}

	public dispose(): Promise<void> {
		for (const model of this.models.values()) {
			model.delete();
		}
		this.models.clear();

		if (this.service) {
			this.service.delete();
			this.service = null;
		}
		this.module = null;
		return Promise.resolve();
	}

	private getInitializedModule(): BergamotEmscriptenModule {
		if (!this.module) {
			throw new Error(
				'BergamotEngine is not initialized. Call initialize() first.',
			);
		}
		return this.module;
	}

	private getInitializedService(): BergamotBlockingService {
		if (!this.service) {
			throw new Error(
				'BergamotEngine is not initialized. Call initialize() first.',
			);
		}
		return this.service;
	}

	private prepareAlignedMemoryFromBuffer(
		buffer: ArrayBuffer,
		alignmentSize: number,
	): BergamotAlignedMemory {
		const wasmModule = this.getInitializedModule();
		const bytes = new Int8Array(buffer);
		const memory = new wasmModule.AlignedMemory(bytes.byteLength, alignmentSize);
		memory.getByteArrayView().set(bytes);
		return memory;
	}
}
