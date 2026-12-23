import { getModelBuffersByteLength } from '../engine/modelSize';
import { loadBergamotWasmModule } from '../engine/wasmLoader';
import { BergamotEngineOptions } from '..';

export { getModelBuffersByteLength };

type WasmModule = Awaited<ReturnType<typeof loadBergamotWasmModule>>;

export type TrackedDeleteHandle = {
	deleteCalls: number;
};

export type TrackedModelHandle = TrackedDeleteHandle & {
	sizeBytes: number;
};

export type TrackedWasmGeneration = {
	/** Cumulative bytes passed to AlignedMemory constructors. */
	allocatedBytes: number;
	/** Bytes owned by TranslationModel handles that are not deleted yet. */
	liveBytes: number;
	/** Highest `liveBytes` observed in this generation. */
	peakBytes: number;
	models: TrackedModelHandle[];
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
	onDelete?: (deleteCalls: number) => void,
): T => {
	const originalDelete = instance.delete.bind(instance);

	Object.defineProperty(instance, 'delete', {
		configurable: true,
		value: () => {
			record.deleteCalls += 1;
			originalDelete();
			onDelete?.(record.deleteCalls);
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
			liveBytes: 0,
			peakBytes: 0,
			models: [],
			services: [],
			vectors: [],
		};
		let pendingAllocatedBytes = 0;

		generations.push(generation);

		const OriginalAlignedMemory = module.AlignedMemory;

		module.AlignedMemory = new Proxy(OriginalAlignedMemory, {
			construct(target, args: unknown[], newTarget) {
				const sizeBytes = Number(args[0]);
				generation.allocatedBytes += sizeBytes;
				pendingAllocatedBytes += sizeBytes;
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
				const sizeBytes = pendingAllocatedBytes;
				pendingAllocatedBytes = 0;
				generation.liveBytes += sizeBytes;
				generation.peakBytes = Math.max(
					generation.peakBytes,
					generation.liveBytes,
				);
				const record: TrackedModelHandle = { deleteCalls: 0, sizeBytes };

				generation.models.push(record);

				return trackDeletes(instance, record, (deleteCalls) => {
					if (deleteCalls === 1) {
						generation.liveBytes -= sizeBytes;
					}
				});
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
