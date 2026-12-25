import { ModelBuffers } from '../types';

/**
 * Accounted WASM bytes for a loaded model: raw sizes of every aligned buffer
 * the engine copies into WASM memory (model, shortlist, vocabs, quality model).
 */
export const getModelBuffersByteLength = (buffers: ModelBuffers): number =>
	buffers.model.byteLength +
	buffers.shortlist.byteLength +
	buffers.vocabs.reduce((total, vocab) => total + vocab.byteLength, 0) +
	(buffers.qualityModel?.byteLength ?? 0);
