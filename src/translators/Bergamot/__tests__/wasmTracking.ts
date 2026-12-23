import { loadBergamotWasmModule } from '../engine/wasmLoader';
import { BergamotEngineOptions, ModelBuffers } from '..';

type WasmModule = Awaited<ReturnType<typeof loadBergamotWasmModule>>;

export type TrackedDeleteHandle = {
	deleteCalls: number;
};

export type TrackedWasmGeneration = {
	allocatedBytes: number;
	models: TrackedDeleteHandle[];
	services: TrackedDeleteHandle[];
	vectors: TrackedDeleteHandle[];
};

export type TrackedWasmModuleLoader = {
	generations: TrackedWasmGeneration[];
	wasmModuleLoader: (options: BergamotEngineOptions) => Promise<WasmModule>;
};

const trackDeletes = <T extends { delete(): void }>(
	instance: T,
	record: TrackedDeleteHandle,
): T => {
	const originalDelete = instance.delete.bind(instance);

	Object.defineProperty(instance, 'delete', {
		configurable: true,
		value: () => {
			record.deleteCalls += 1;
			originalDelete();
		},
		writable: true,
	});

	return instance;
};

/**
 * Wraps the real WASM module loader with spies that record created handles,
 * their delete calls, and bytes copied into aligned WASM memory. The underlying
 * module is always the real Emscripten build.
 */
export const createTrackedWasmModuleLoader = (): TrackedWasmModuleLoader => {
	const generations: TrackedWasmGeneration[] = [];

	const wasmModuleLoader = async (options: BergamotEngineOptions) => {
		const module = await loadBergamotWasmModule(options);
		const generation: TrackedWasmGeneration = {
			allocatedBytes: 0,
			models: [],
			services: [],
			vectors: [],
		};

		generations.push(generation);

		const OriginalAlignedMemory = module.AlignedMemory;

		module.AlignedMemory = new Proxy(OriginalAlignedMemory, {
			construct(target, args: unknown[], newTarget) {
				generation.allocatedBytes += Number(args[0]);
				return Reflect.construct(target, args, newTarget) as object;
			},
		});

		const OriginalBlockingService = module.BlockingService;

		module.BlockingService = new Proxy(OriginalBlockingService, {
			construct(target, args: unknown[], newTarget) {
				const instance = Reflect.construct(
					target,
					args,
					newTarget,
				) as InstanceType<typeof OriginalBlockingService>;
				const record: TrackedDeleteHandle = { deleteCalls: 0 };

				generation.services.push(record);

				return trackDeletes(instance, record);
			},
		});

		const OriginalTranslationModel = module.TranslationModel;

		module.TranslationModel = new Proxy(OriginalTranslationModel, {
			construct(target, args: unknown[], newTarget) {
				const instance = Reflect.construct(
					target,
					args,
					newTarget,
				) as InstanceType<typeof OriginalTranslationModel>;
				const record: TrackedDeleteHandle = { deleteCalls: 0 };

				generation.models.push(record);

				return trackDeletes(instance, record);
			},
		});

		const wrapVector = <T extends { delete(): void }>(
			ctor: new () => T,
		): new () => T =>
			new Proxy(ctor, {
				construct(target, args: unknown[], newTarget) {
					const instance = Reflect.construct(target, args, newTarget) as T;
					const record: TrackedDeleteHandle = { deleteCalls: 0 };

					generation.vectors.push(record);

					return trackDeletes(instance, record);
				},
			});

		module.VectorString = wrapVector(module.VectorString);
		module.VectorResponseOptions = wrapVector(module.VectorResponseOptions);

		return module;
	};

	return { generations, wasmModuleLoader };
};

export const getModelBuffersByteLength = (buffers: ModelBuffers): number =>
	buffers.model.byteLength +
	buffers.shortlist.byteLength +
	buffers.vocabs.reduce((total, vocab) => total + vocab.byteLength, 0) +
	(buffers.qualityModel?.byteLength ?? 0);
