import { z } from 'zod';

import { LanguagesDirection, ModelBuffers } from '../../types';

import { IBergamotModelStorage } from '../types';

const modelMetaSchema = z.object({
	from: z.string(),
	to: z.string(),
	vocabCount: z.number().int().nonnegative(),
	hasQualityModel: z.boolean(),
	config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
});

type ModelMeta = z.infer<typeof modelMetaSchema>;

const META_FILENAME = 'meta.json';
const MODEL_FILENAME = 'model.bin';
const SHORTLIST_FILENAME = 'shortlist.bin';
const QUALITY_MODEL_FILENAME = 'qualityModel.bin';

const getVocabFilename = (index: number): string => `vocab-${index}.bin`;

const toSafeDirName = ({ from, to }: LanguagesDirection): string =>
	`${encodeURIComponent(from)}-${encodeURIComponent(to)}`;

const toArrayBuffer = (buffer: Uint8Array): ArrayBuffer => {
	const copy = new Uint8Array(buffer.byteLength);
	copy.set(buffer);
	return copy.buffer;
};

const dynamicImport = <T>(specifier: string): Promise<T> =>
	// Use a variable specifier so browser bundlers (Vite/Webpack) do not statically
	// try to bundle Node built-ins (`node:fs/promises`, `node:path`).
	import(/* @vite-ignore */ /* webpackIgnore: true */ specifier) as Promise<T>;

/**
 * Node.js filesystem implementation of `IBergamotModelStorage`.
 *
 * Persists each direct model in `<cacheDir>/<from>-<to>/` as raw binary files
 * plus a `meta.json` manifest written last for crash-safety.
 */
export class FileSystemModelStorage implements IBergamotModelStorage {
	private readonly cacheDir: string;

	constructor(cacheDir: string) {
		this.cacheDir = cacheDir;
	}

	public async list(): Promise<LanguagesDirection[]> {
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

		const directions: LanguagesDirection[] = [];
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

	public async has(direction: LanguagesDirection): Promise<boolean> {
		const path = await dynamicImport<typeof import('node:path')>('node:path');
		const metaPath = path.join(
			this.cacheDir,
			toSafeDirName(direction),
			META_FILENAME,
		);
		const meta = await this.readMeta(metaPath);
		return meta !== null;
	}

	public async get(direction: LanguagesDirection): Promise<ModelBuffers | null> {
		const [fs, path] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
		]);

		const modelDir = path.join(this.cacheDir, toSafeDirName(direction));
		const meta = await this.readMeta(path.join(modelDir, META_FILENAME));
		if (!meta) {
			return null;
		}

		try {
			const [modelBuf, shortlistBuf, qualityModelBuf, ...vocabBufs] =
				await Promise.all([
					fs.readFile(path.join(modelDir, MODEL_FILENAME)),
					fs.readFile(path.join(modelDir, SHORTLIST_FILENAME)),
					meta.hasQualityModel
						? fs.readFile(path.join(modelDir, QUALITY_MODEL_FILENAME))
						: Promise.resolve(null),
					...Array.from({ length: meta.vocabCount }, (_, idx) =>
						fs.readFile(path.join(modelDir, getVocabFilename(idx))),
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
			return null;
		}
	}

	public async set(
		direction: LanguagesDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		const [fs, path] = await Promise.all([
			dynamicImport<typeof import('node:fs/promises')>('node:fs/promises'),
			dynamicImport<typeof import('node:path')>('node:path'),
		]);

		const modelDir = path.join(this.cacheDir, toSafeDirName(direction));
		await fs.mkdir(modelDir, { recursive: true });

		// Write all binary files first so an interrupted write never looks valid
		await Promise.all([
			fs.writeFile(
				path.join(modelDir, MODEL_FILENAME),
				new Uint8Array(buffers.model),
			),
			fs.writeFile(
				path.join(modelDir, SHORTLIST_FILENAME),
				new Uint8Array(buffers.shortlist),
			),
			buffers.qualityModel
				? fs.writeFile(
						path.join(modelDir, QUALITY_MODEL_FILENAME),
						new Uint8Array(buffers.qualityModel),
					)
				: Promise.resolve(),
			...buffers.vocabs.map((vocab, idx) =>
				fs.writeFile(
					path.join(modelDir, getVocabFilename(idx)),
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
		};

		// Write meta.json last to commit the entry
		await fs.writeFile(
			path.join(modelDir, META_FILENAME),
			JSON.stringify(meta, null, 2),
			'utf8',
		);
	}

	public async delete(direction: LanguagesDirection): Promise<void> {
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
