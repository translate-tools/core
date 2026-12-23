export type TranslationDirection = { from: string; to: string };

export type ModelConfig = Record<string, string | boolean>;

export type ModelBuffers = {
	model: ArrayBuffer;
	shortlist: ArrayBuffer;
	vocabs: ArrayBuffer[];
	qualityModel: ArrayBuffer | null;
	config?: ModelConfig;
};
