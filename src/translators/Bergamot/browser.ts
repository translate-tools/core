/**
 * Browser-only Bergamot adapters. A Bergamot-scoped namespace mirroring
 * `node.ts`: Web Worker execution lives here, out of the isomorphic core
 * barrel, so Node bundles never reach DOM `Worker` types.
 */
export type { BrowserBergamotTranslatorOptions } from './BrowserBergamotTranslator';
export { BrowserBergamotTranslator } from './BrowserBergamotTranslator';
export type { WorkerBergamotEngineOptions } from './engine/worker/WorkerBergamotEngine';
export { WorkerBergamotEngine } from './engine/worker/WorkerBergamotEngine';
