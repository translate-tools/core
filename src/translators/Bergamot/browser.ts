/**
 * Browser-only Bergamot adapters. A Bergamot-scoped namespace mirroring
 * `node.ts`: Web Worker execution lives here, out of the isomorphic core
 * barrel, so Node bundles never reach DOM `Worker` types.
 */
export type { BergamotBrowserTranslatorOptions } from './BergamotBrowserTranslator';
export { BergamotBrowserTranslator } from './BergamotBrowserTranslator';
export type { BergamotWebWorkerEngineOptions } from './engine/worker/BergamotWebWorkerEngine';
export { BergamotWebWorkerEngine } from './engine/worker/BergamotWebWorkerEngine';
export { BergamotIndexedDBModelStorage } from './model/storage/BergamotIndexedDBModelStorage';
export type { BergamotIndexedDBModelStorageOptions } from './model/storage/BergamotIndexedDBModelStorage';
