/**
 * Node.js-only Bergamot adapters. A Bergamot-scoped namespace so environment
 * specific modules never mix with the isomorphic core barrel; the engine
 * module keeps its static `node:` imports out of browser bundles.
 */
export type { NodeWorkerBergamotEngineOptions } from './engine/worker/NodeWorkerBergamotEngine';
export { NodeWorkerBergamotEngine } from './engine/worker/NodeWorkerBergamotEngine';
export { FileSystemModelStorage } from './model/storage/FileSystemModelStorage';
export type { NodeBergamotTranslatorOptions } from './NodeBergamotTranslator';
export { NodeBergamotTranslator } from './NodeBergamotTranslator';
