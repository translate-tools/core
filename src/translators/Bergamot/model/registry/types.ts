import { ModelConfig, TranslationDirection } from '../../types';

export type ModelFileCompression = 'none' | 'gzip';

export type RegistryModelFileReference = {
	url: string;
	compression: ModelFileCompression;
	size?: number;
	uncompressedSize?: number;
	expectedSha256Hash?: string;
};

export type RegistryTranslationModel = TranslationDirection & {
	files: Record<string, RegistryModelFileReference>;
	config: ModelConfig;
};

/** Client-side resource limits applied while resolving model candidates. */
export type ModelSelectionPreferences = {
	/** Maximum acceptable model binary size in bytes; oversized candidates are eliminated. */
	maxModelBytes?: number;
};

export interface IBergamotRegistryProvider {
	getModels(): Promise<RegistryTranslationModel[]>;
}
