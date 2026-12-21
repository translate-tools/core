import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';
import { Fetcher } from '../../../../utils/fetcher/types';
import { sha256Hex } from '../../../../utils/hash';
import { LanguagesDirection, ModelBuffers, ModelConfig } from '../../types';

import { IBergamotModelProvider } from '../types';
import { AggregatedBergamotRegistryProvider } from './AggregatedBergamotRegistryProvider';
import { LegacyBergamotRegistryProvider } from './LegacyBergamotRegistryProvider';
import { MozillaBergamotRegistryProvider } from './MozillaBergamotRegistryProvider';
import {
	IBergamotRegistryProvider,
	RegistryModelFileReference,
	RegistryTranslationModel,
} from './types';

export type RegistryBergamotModelProviderOptions = {
	/**
	 * Registry source supplying available models. Defaults to an aggregated
	 * view of the Mozilla and Legacy registries (Mozilla first; a failing
	 * contributor is skipped with a warning).
	 */
	registryProvider?: IBergamotRegistryProvider;

	/** Fetcher for registry and model downloads. Defaults to `basicFetcher`. */
	fetcher?: Fetcher;

	downloadTimeout?: number;
	fileDecoder?: IModelFileDecoder;

	/**
	 * Verifies SHA-256 integrity of every downloaded file (default: off). When on,
	 * files without a valid `expectedSha256Hash` throw; environments without
	 * `crypto.subtle` log a warning and skip verification for that download. Note:
	 * some registries hash only their `model` part, so enabling this against such
	 * registries fails until all parts carry hashes.
	 */
	verifyIntegrity?: boolean;
};

export interface IModelFileDecoder {
	decode(
		buffer: ArrayBuffer,
		compression: RegistryModelFileReference['compression'],
	): Promise<ArrayBuffer>;
}

/**
 * Uses browser-native decompression APIs.
 *
 * A custom decoder can be injected for environments without
 * DecompressionStream support.
 */
export class BrowserModelFileDecoder implements IModelFileDecoder {
	// Stateless arrow field: satisfies the interface without instance coupling.
	// eslint-disable-next-line class-methods-use-this
	public readonly decode = async (
		buffer: ArrayBuffer,
		compression: RegistryModelFileReference['compression'],
	): Promise<ArrayBuffer> => {
		if (compression === 'none') {
			return buffer;
		}

		if (typeof DecompressionStream === 'undefined') {
			throw new Error('Gzip decompression is not supported in this environment');
		}

		const stream = new Blob([buffer])
			.stream()
			.pipeThrough(new DecompressionStream(compression));

		return new Response(stream).arrayBuffer();
	};
}

/**
 * Downloads model files using a normalized model registry.
 *
 * Registry-specific fetching and parsing are delegated to
 * IBergamotRegistryProvider implementations.
 */
export class RegistryBergamotModelProvider implements IBergamotModelProvider {
	private readonly registryProvider: IBergamotRegistryProvider;
	private readonly fetcher: Fetcher;
	private readonly downloadTimeout: number;
	private readonly fileDecoder: IModelFileDecoder;
	private readonly verifyIntegrity: boolean;

	private registryPromise: Promise<RegistryTranslationModel[]> | null = null;
	private readonly inFlightDownloads = new Map<string, Promise<ModelBuffers>>();

	constructor(options: RegistryBergamotModelProviderOptions = {}) {
		this.registryProvider =
			options.registryProvider ??
			new AggregatedBergamotRegistryProvider({
				registries: [
					new MozillaBergamotRegistryProvider(),
					new LegacyBergamotRegistryProvider(),
				],
			});
		this.fetcher = options.fetcher ?? basicFetcher;
		this.downloadTimeout = options.downloadTimeout ?? 60_000;
		this.fileDecoder = options.fileDecoder ?? new BrowserModelFileDecoder();
		this.verifyIntegrity = options.verifyIntegrity ?? false;
	}

	public async getAvailableModels(): Promise<LanguagesDirection[]> {
		const models = await this.loadRegistry();

		return models.map(({ from, to }) => ({ from, to }));
	}

	public getModel(direction: LanguagesDirection): Promise<ModelBuffers> {
		const key = JSON.stringify(direction);

		let pending = this.inFlightDownloads.get(key);

		if (!pending) {
			pending = (async () => {
				try {
					return await this.downloadModel(direction);
				} finally {
					this.inFlightDownloads.delete(key);
				}
			})();

			this.inFlightDownloads.set(key, pending);
		}

		return pending;
	}

	private loadRegistry(): Promise<RegistryTranslationModel[]> {
		if (!this.registryPromise) {
			const promise = this.registryProvider.getModels();

			this.registryPromise = promise;

			void promise.catch(() => {
				if (this.registryPromise === promise) {
					this.registryPromise = null;
				}
			});
		}

		return this.registryPromise;
	}

	private async downloadModel(direction: LanguagesDirection): Promise<ModelBuffers> {
		const registry = await this.loadRegistry();

		const entry = registry.find(
			(model) => model.from === direction.from && model.to === direction.to,
		);

		if (!entry) {
			throw new Error(
				`No model for '${direction.from}' -> '${direction.to}' in registry`,
			);
		}

		const downloadedEntries = await Promise.all(
			Object.entries(entry.files).map(async ([part, file]) => {
				const buffer = await this.downloadFile(file, direction);
				return [part, buffer] as const;
			}),
		);

		// Part names are registry-defined strings; any part may be absent.
		const buffers: Partial<Record<string, ArrayBuffer>> =
			Object.fromEntries(downloadedEntries);

		let vocabs: ArrayBuffer[];

		if (buffers.vocab) {
			vocabs = [buffers.vocab];
		} else if (buffers.trgvocab && buffers.srcvocab) {
			vocabs = [buffers.srcvocab, buffers.trgvocab];
		} else {
			throw new Error(
				`Could not identify vocab files for ${direction.from}->${direction.to} model`,
			);
		}

		const config: ModelConfig = {};

		// Marian requires shifted int8 GEMM precision for intgemm8-quantized weights.
		const declaredFiles: Partial<Record<string, RegistryModelFileReference>> =
			entry.files;

		if (/intgemm8\.bin(?:\.gz)?$/i.test(declaredFiles.model?.url ?? '')) {
			config['gemm-precision'] = 'int8shiftAll';
		}

		// Quality estimation needs cost computation, which the engine skips by default.
		if (buffers.qualityModel) {
			config['skip-cost'] = false;
		}

		// Explicit registry configuration takes precedence over derived defaults.
		Object.assign(config, entry.config);

		if (!buffers.model || !buffers.lex) {
			throw new Error(
				`Missing model or shortlist buffer for ${direction.from}->${direction.to}`,
			);
		}

		return {
			model: buffers.model,
			shortlist: buffers.lex,
			vocabs,
			qualityModel: buffers.qualityModel ?? null,
			config,
		};
	}

	private async downloadFile(
		file: RegistryModelFileReference,
		direction: LanguagesDirection,
	): Promise<ArrayBuffer> {
		const decoded = await this.downloadDecodedFile(file, direction);

		// Integrity runs outside the fetch wrapper so corruption failures are never
		// mislabeled as network errors.
		await this.verifyDownloadedFile(file, decoded);

		return decoded;
	}

	private async downloadDecodedFile(
		file: RegistryModelFileReference,
		direction: LanguagesDirection,
	): Promise<ArrayBuffer> {
		const controller = new AbortController();

		const timeout =
			this.downloadTimeout > 0
				? setTimeout(() => {
						controller.abort();
					}, this.downloadTimeout)
				: null;

		try {
			const response = await this.fetcher(file.url, {
				responseType: 'arrayBuffer',
				signal: controller.signal,
			});

			if (!response.ok) {
				throw new Error(`HTTP ${response.status} ${response.statusText}`);
			}

			return await this.fileDecoder.decode(response.data, file.compression);
		} catch (cause) {
			throw new Error(
				`Could not fetch ${file.url} for ${direction.from}->${direction.to} model: ${
					cause instanceof Error ? cause.message : String(cause)
				}`,
			);
		} finally {
			if (timeout !== null) {
				clearTimeout(timeout);
			}
		}
	}

	/**
	 * Enforced checks when `verifyIntegrity` is on: every file must carry a valid
	 * `expectedSha256Hash` matching its digest. Missing `crypto.subtle` means
	 * enforcement cannot run: warn and pass the buffer through untouched.
	 */
	private async verifyDownloadedFile(
		file: RegistryModelFileReference,
		buffer: ArrayBuffer,
	): Promise<void> {
		if (!this.verifyIntegrity) {
			return;
		}

		const actual = await sha256Hex(buffer);

		if (actual === undefined) {
			console.warn(
				`Failed to verify integrity of ${file.url}: crypto.subtle is unavailable in this environment`,
			);

			return;
		}

		const expected = file.expectedSha256Hash;

		if (expected === undefined) {
			throw new Error(
				`Integrity enforcement requires expectedSha256Hash, but '${file.url}' provides none`,
			);
		}

		if (!/^[0-9a-f]{64}$/i.test(expected)) {
			throw new Error(
				`Corrupted integrity metadata for ${file.url}: '${expected}' is not a 64-character hex digest`,
			);
		}

		if (actual !== expected.toLowerCase()) {
			throw new Error(
				`Integrity check failed for ${file.url}: expected ${expected.toLowerCase()}, got ${actual}`,
			);
		}
	}
}
