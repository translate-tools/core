import type {
	BergamotAlignedMemory,
	BergamotBlockingService,
	BergamotEmscriptenModule,
	BergamotWasmTranslationModel,
} from '@anylang/bergamot-wasm';

import { LanguagesDirection, ModelBuffers } from '../types';
import {
	BergamotEngineOptions,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	IBergamotEngine,
} from './types';
import { loadBergamotWasmModule } from './wasmLoader';
import { YAML } from './YAML';

/**
 * In-process Bergamot WASM engine that works in both Node.js and browsers.
 */
export class BergamotEngine implements IBergamotEngine {
	private options: BergamotEngineOptions = {};
	private models = new Map<string, BergamotWasmTranslationModel>();
	private module: BergamotEmscriptenModule | null = null;
	private service: BergamotBlockingService | null = null;

	public async initialize(options?: BergamotEngineOptions): Promise<void> {
		this.options = options ?? {};
		this.models = new Map();

		this.module = await loadBergamotWasmModule(this.options);
		this.service = new this.module.BlockingService({
			cacheSize: Math.max(this.options.cacheSize ?? 0, 0),
		});
	}

	public hasTranslationModel({ from, to }: LanguagesDirection): Promise<boolean> {
		const key = JSON.stringify({ from, to });
		return Promise.resolve(this.models.has(key));
	}

	public loadTranslationModel(
		{ from, to }: LanguagesDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		const wasmModule = this.getInitializedModule();

		const uniqueVocabs = buffers.vocabs.filter(
			(vocab, index, vocabs) => !vocabs.slice(0, index).includes(vocab),
		);

		const modelMemory = this.prepareAlignedMemoryFromBuffer(buffers.model, 256);
		const shortlistMemory = this.prepareAlignedMemoryFromBuffer(
			buffers.shortlist,
			64,
		);
		const qualityModel = buffers.qualityModel
			? this.prepareAlignedMemoryFromBuffer(buffers.qualityModel, 64)
			: null;
		const vocabMemory = uniqueVocabs.map((vocab) =>
			this.prepareAlignedMemoryFromBuffer(vocab, 64),
		);

		const vocabs = new wasmModule.AlignedMemoryList();
		vocabMemory.forEach((vocab) => {
			vocabs.push_back(vocab);
		});

		const modelConfig = YAML.parse(`
			beam-size: 1
			normalize: 1.0
			word-penalty: 0
			cpu-threads: 0
			gemm-precision: int8shiftAlphaAll
			skip-cost: true
		`);

		if (buffers.config) {
			Object.assign(modelConfig, buffers.config);
		}

		if (modelConfig['gemm-precision'] === 'int8') {
			modelConfig['gemm-precision'] = 'int8shiftAll';
		}

		Object.assign(
			modelConfig,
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

	public freeTranslationModel({ from, to }: LanguagesDirection): Promise<void> {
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
