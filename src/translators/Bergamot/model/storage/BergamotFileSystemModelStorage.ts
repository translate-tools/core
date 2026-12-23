import { z } from 'zod';

import { ModelBuffers, TranslationDirection } from '../../types';

import { IBergamotModelStorage } from '../types';

const modelMetaSchema = z.object({
	from: z.string(),
	to: z.string(),
	vocabCount: z.number().int().nonnegative(),
	hasQualityModel: z.boolean(),
	config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
	generation: z.string().optional(),
});

type ModelMeta = z.infer<typeof modelMetaSchema>;

const META_FILENAME = 'meta.json';
const MODEL_FILENAME = 'model.bin';
const SHORTLIST_FILENAME = 'shortlist.bin';
const QUALITY_MODEL_FILENAME = 'qualityModel.bin';

const getVocabFilename = (index: number): string => `vocab-${index}.bin`;

const STAGING_DIR_PREFIX = '.tmp-';

const encodeDirComponent = (value: string): string =>
	encodeURIComponent(value).replaceAll('-', '%2D');

const toSafeDirName = ({ from, to }: TranslationDirection): string =>
	`${encodeDirComponent(from)}-${encodeDirComponent(to)}`;

const toArrayBuffer = (buffer: Uint8Array): ArrayBuffer => {
	const copy = new Uint8Array(buffer.byteLength);
	copy.set(buffer);
	return copy.buffer;
};

const dynamicImport = <T>(specifier: string): Promise<T> =>
	// Use a variable specifier so browser bundlers (Vite/Webpack) do not statically
	// try to bundle Node built-ins (`node:fs/promises`, `node:path`).
	import(/* @vite-ignore */ /* webpackIgnore: true */ specifier) as Promise<T>;

const createGenerationId = async (): Promise<string> => {
	const crypto = await dynamicImport<typeof import('node:crypto')>('node:crypto');
	return crypto.randomUUID();
};

const removeSnapshot = async (
	fs: typeof import('node:fs/promises'),
	path: typeof import('node:path'),
	modelDir: string,
	meta: ModelMeta,
): Promise<void> => {
	if (meta.generation) {
		await fs
			.rm(path.join(modelDir, meta.generation), {
				recursive: true,
				force: true,
			})
			.catch(() => undefined);
		return;
	}

	// Legacy flat layout: remove its data files, never the freshly committed meta.
	const legacyFiles = [
		MODEL_FILENAME,
		SHORTLIST_FILENAME,
		...(meta.hasQualityModel ? [QUALITY_MODEL_FILENAME] : []),
		...Array.from({ length: meta.vocabCount }, (_, index) => getVocabFilename(index)),
	];

	await Promise.all(
		legacyFiles.map((filename) =>
			fs.rm(path.join(modelDir, filename), { force: true }).catch(() => undefined),
		),
	);
};

/**
 * Node.js filesystem implementation of `IBergamotModelStorage`.
 *
 * Persists each direct model in `<cacheDir>/<from>-<to>/` as an immutable
 * generation directory plus a `meta.json` pointer replaced by atomic rename,
 * so readers only ever observe a complete committed snapshot.
 */
export class BergamotFileSystemModelStorage implements IBergamotModelStorage {
	private readonly cacheDir: string;

	constructor(cacheDir: string) {
		this.cacheDir = cacheDir;
	}

	public async list(): Promise<TranslationDirection[]> {
		const [fs, path] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
		]);

		let entries;
		try {
			entries = await fs.readdir(this.cacheDir, { withFileTypes: true });
		} catch {
			return [];
		}

		const directions: TranslationDirection[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;

			const metaPath = path.join(this.cacheDir, entry.name, META_FILENAME);
			const meta = await this.readMeta(metaPath);
			if (meta) {
				directions.push({ from: meta.from, to: meta.to });
			}
		}

		return directions;
	}

	public async has(direction: TranslationDirection): Promise<boolean> {
		const path = await dynamicImport<typeof import('node:path')>('node:path');
		const metaPath = path.join(
			this.cacheDir,
			toSafeDirName(direction),
			META_FILENAME,
		);
		const meta = await this.readMeta(metaPath);
		return meta !== null && meta.from === direction.from && meta.to === direction.to;
	}

	public async get(direction: TranslationDirection): Promise<ModelBuffers | null> {
		const [fs, path] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
		]);

		const modelDir = path.join(this.cacheDir, toSafeDirName(direction));
		const metaPath = path.join(modelDir, META_FILENAME);

		// A cleanup may remove the generation we read right before our file reads.
		// Retry once by re-reading meta.json to pick up the newly committed generation.
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const meta = await this.readMeta(metaPath);
			if (!meta || meta.from !== direction.from || meta.to !== direction.to) {
				return null;
			}

			const dataDir = meta.generation
				? path.join(modelDir, meta.generation)
				: modelDir;

			try {
				const [modelBuf, shortlistBuf, qualityModelBuf, ...vocabBufs] =
					await Promise.all([
						fs.readFile(path.join(dataDir, MODEL_FILENAME)),
						fs.readFile(path.join(dataDir, SHORTLIST_FILENAME)),
						meta.hasQualityModel
							? fs.readFile(path.join(dataDir, QUALITY_MODEL_FILENAME))
							: Promise.resolve(null),
						...Array.from({ length: meta.vocabCount }, (_, idx) =>
							fs.readFile(path.join(dataDir, getVocabFilename(idx))),
						),
					]);

				return {
					model: toArrayBuffer(modelBuf),
					shortlist: toArrayBuffer(shortlistBuf),
					vocabs: vocabBufs.map((buf) => toArrayBuffer(buf)),
					qualityModel: qualityModelBuf ? toArrayBuffer(qualityModelBuf) : null,
					config: meta.config,
				};
			} catch {
				// Retry with the current meta.json on the next iteration.
			}
		}

		return null;
	}

	public async set(
		direction: TranslationDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		const [fs, path, generation] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
			createGenerationId(),
		]);

		const modelDir = path.join(this.cacheDir, toSafeDirName(direction));
		await fs.mkdir(modelDir, { recursive: true });

		const previousMeta = await this.readMeta(path.join(modelDir, META_FILENAME));

		const stagingDir = path.join(modelDir, `${STAGING_DIR_PREFIX}${generation}`);
		const generationDir = path.join(modelDir, generation);

		try {
			await fs.mkdir(stagingDir, { recursive: true });

			// Write the complete snapshot into staging; nothing outside can see it yet.
			await Promise.all([
				fs.writeFile(
					path.join(stagingDir, MODEL_FILENAME),
					new Uint8Array(buffers.model),
				),
				fs.writeFile(
					path.join(stagingDir, SHORTLIST_FILENAME),
					new Uint8Array(buffers.shortlist),
				),
				buffers.qualityModel
					? fs.writeFile(
							path.join(stagingDir, QUALITY_MODEL_FILENAME),
							new Uint8Array(buffers.qualityModel),
						)
					: Promise.resolve(),
				...buffers.vocabs.map((vocab, idx) =>
					fs.writeFile(
						path.join(stagingDir, getVocabFilename(idx)),
						new Uint8Array(vocab),
					),
				),
			]);

			const meta: ModelMeta = {
				from: direction.from,
				to: direction.to,
				vocabCount: buffers.vocabs.length,
				hasQualityModel: buffers.qualityModel !== null,
				config: buffers.config,
				generation,
			};

			await fs.writeFile(
				path.join(stagingDir, META_FILENAME),
				JSON.stringify(meta, null, 2),
				'utf8',
			);

			// Publish an immutable generation, then atomically commit it by
			// replacing meta.json. Before this rename readers see the old snapshot.
			await fs.rename(stagingDir, generationDir);
			await fs.rename(
				path.join(generationDir, META_FILENAME),
				path.join(modelDir, META_FILENAME),
			);
		} catch (error) {
			// Discard uncommitted data; previous meta/generation stay untouched.
			await fs
				.rm(stagingDir, { recursive: true, force: true })
				.catch(() => undefined);
			await fs
				.rm(generationDir, { recursive: true, force: true })
				.catch(() => undefined);
			throw error;
		}

		if (previousMeta) {
			await removeSnapshot(fs, path, modelDir, previousMeta);
		}
	}

	public async delete(direction: TranslationDirection): Promise<void> {
		const [fs, path] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
		]);

		const modelDir = path.join(this.cacheDir, toSafeDirName(direction));
		await fs.rm(modelDir, { recursive: true, force: true });
	}

	// eslint-disable-next-line class-methods-use-this
	private async readMeta(metaPath: string): Promise<ModelMeta | null> {
		const fs =
			await dynamicImport<typeof import('node:fs/promises')>('node:fs/promises');
		try {
			const raw = await fs.readFile(metaPath, 'utf8');
			return modelMetaSchema.parse(JSON.parse(raw));
		} catch {
			return null;
		}
	}
}
