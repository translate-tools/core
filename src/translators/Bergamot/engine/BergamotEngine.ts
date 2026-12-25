/* eslint-disable @typescript-eslint/require-await */
import type {
	BergamotAlignedMemory,
	BergamotBlockingService,
	BergamotEmscriptenModule,
	BergamotWasmTranslationModel,
} from '@anylang/bergamot-wasm';

import { ModelBuffers, TranslationDirection } from '../types';
import { BergamotLruModelResidencyManager } from './BergamotLruModelResidencyManager';
import { BergamotModelNotLoadedError } from './BergamotModelNotLoadedError';
import { buildMarianConfig } from './modelConfig';
import { getModelBuffersByteLength } from './modelSize';
import {
	BergamotEngineDependencies,
	BergamotEngineOptions,
	BergamotLoadTranslationModelsOptions,
	BergamotModelFreedReason,
	BergamotModelLoadRequest,
	BergamotResidentModel,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	IBergamotEngine,
	IBergamotModelResidencyManager,
} from './types';
import { loadBergamotWasmModule } from './wasmLoader';
import { YAML } from './YAML';

const getDirectionKey = ({ from, to }: TranslationDirection): string =>
	JSON.stringify({ from, to });

const assertUniqueRequests = (requests: readonly BergamotModelLoadRequest[]): void => {
	const keys = new Set<string>();

	for (const { direction } of requests) {
		const key = getDirectionKey(direction);

		if (keys.has(key)) {
			throw new Error(
				`Duplicate translation model direction "${direction.from}->${direction.to}" in batch`,
			);
		}

		keys.add(key);
	}
};

/**
 * In-process Bergamot WASM engine that works in both Node.js and browsers.
 */
export class BergamotEngine implements IBergamotEngine {
	private residency: IBergamotModelResidencyManager;
	private models = new Map<string, BergamotWasmTranslationModel>();
	private module: BergamotEmscriptenModule | null = null;
	private service: BergamotBlockingService | null = null;

	constructor(protected readonly dependencies: BergamotEngineDependencies = {}) {
		this.residency = this.resolveResidency();
	}

	public async initialize(options: BergamotEngineOptions = {}): Promise<void> {
		const wasmModuleLoader =
			this.dependencies.wasmModuleLoader ?? loadBergamotWasmModule;
		const module = await wasmModuleLoader(options);
		const service = new module.BlockingService({
			cacheSize: Math.max(options.cacheSize ?? 0, 0),
		});

		const previousModels = [...this.models.values()];
		const previousService = this.service;

		this.models = new Map();
		this.module = module;
		this.service = service;

		// A new generation invalidates every previous resident, including those
		// tracked by a superseded injected policy.
		this.dependencies.modelResidency?.reset();
		this.residency = this.resolveResidency(options);
		this.residency.reset();

		// Dispose the superseded generation after the swap. Concurrent
		// initialize() calls each dispose whichever generation is current when
		// they complete, so the final surviving generation stays intact.
		for (const model of previousModels) {
			model.delete();
		}
		previousService?.delete();
	}

	public hasTranslationModel(direction: TranslationDirection): Promise<boolean> {
		return Promise.resolve(this.models.has(getDirectionKey(direction)));
	}

	public async loadTranslationModels(
		requests: readonly BergamotModelLoadRequest[],
		options: BergamotLoadTranslationModelsOptions = {},
	): Promise<void> {
		const wasmModule = this.getInitializedModule();

		if (requests.length === 0) {
			return;
		}

		assertUniqueRequests(requests);

		const entries = requests.map(({ direction, buffers }) => ({
			direction,
			buffers,
			sizeBytes: getModelBuffersByteLength(buffers),
		}));
		const incoming: BergamotResidentModel[] = entries.map(
			({ direction, sizeBytes }) => ({ direction, sizeBytes }),
		);
		const plan = this.residency.planAdmission({
			incoming,
			protectedDirections: options.protectedDirections,
		});

		this.assertValidEvictionPlan(plan.victims, incoming, options.protectedDirections);

		this.freeModels(plan.victims, 'evicted');
		this.freeModels(
			entries.map(({ direction }) => direction),
			'replaced',
		);

		for (const { direction, buffers, sizeBytes } of entries) {
			const model = this.createTranslationModel(wasmModule, buffers);

			this.models.set(getDirectionKey(direction), model);
			this.residency.recordLoaded([{ direction, sizeBytes }]);
		}
	}

	public freeTranslationModels(
		directions: readonly TranslationDirection[],
	): Promise<void> {
		this.freeModels(directions, 'released');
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
					throw new BergamotModelNotLoadedError({ from, to });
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

			this.residency.recordUsed({ directions: models });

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
		this.residency.reset();
		return Promise.resolve();
	}

	private resolveResidency(
		options?: BergamotEngineOptions,
	): IBergamotModelResidencyManager {
		if (options?.maxLoadedModelBytes !== undefined) {
			return new BergamotLruModelResidencyManager({
				limitBytes: options.maxLoadedModelBytes,
			});
		}

		return this.dependencies.modelResidency ?? new BergamotLruModelResidencyManager();
	}

	private assertValidEvictionPlan(
		victims: readonly TranslationDirection[],
		incoming: readonly BergamotResidentModel[],
		protectedDirections: readonly TranslationDirection[] = [],
	): void {
		const protectedKeys = new Set<string>([
			...incoming.map(({ direction }) => getDirectionKey(direction)),
			...protectedDirections.map(getDirectionKey),
		]);
		const victimKeys = new Set<string>();

		for (const victim of victims) {
			const key = getDirectionKey(victim);

			if (victimKeys.has(key)) {
				throw new Error(
					`Residency manager returned duplicate eviction victim "${victim.from}->${victim.to}"`,
				);
			}

			if (!this.models.has(key)) {
				throw new Error(
					`Residency manager selected non-resident victim "${victim.from}->${victim.to}"`,
				);
			}

			if (protectedKeys.has(key)) {
				throw new Error(
					`Residency manager selected protected victim "${victim.from}->${victim.to}"`,
				);
			}

			victimKeys.add(key);
		}
	}

	private freeModels(
		directions: readonly TranslationDirection[],
		reason: BergamotModelFreedReason,
	): void {
		const freed: TranslationDirection[] = [];
		const seen = new Set<string>();

		for (const direction of directions) {
			const key = getDirectionKey(direction);

			if (seen.has(key)) {
				continue;
			}
			seen.add(key);

			const model = this.models.get(key);

			if (!model) {
				continue;
			}

			this.models.delete(key);
			model.delete();
			freed.push(direction);
		}

		if (freed.length > 0) {
			this.residency.recordFreed({ directions: freed, reason });
		}
	}

	private createTranslationModel(
		wasmModule: BergamotEmscriptenModule,
		buffers: ModelBuffers,
	): BergamotWasmTranslationModel {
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

		return new wasmModule.TranslationModel(
			YAML.stringify(modelConfig),
			modelMemory,
			shortlistMemory,
			vocabs,
			qualityModel,
		);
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
