import { LanguagesDirection, ModelConfig } from '../../types';

export type ModelFileCompression = 'none' | 'gzip';

export type RegistryModelFileReference = {
	url: string;
	compression: ModelFileCompression;
	size?: number;
	uncompressedSize?: number;
	expectedSha256Hash?: string;
};

export type RegistryTranslationModel = LanguagesDirection & {
	files: Record<string, RegistryModelFileReference>;
	config: ModelConfig;
	architecture?: string;
	releaseStatus?: string | null;
};

export interface IBergamotRegistryProvider {
	getModels(): Promise<RegistryTranslationModel[]>;
}
