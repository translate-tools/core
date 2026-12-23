import path from 'node:path';
import { Worker } from 'node:worker_threads';

/**
 * Spawns a Node worker thread running the real TypeScript worker source
 * (`bergamot.node-worker.ts`), compiled on the fly inside the thread by tsx's
 * CommonJS require hook — registered via the worker's `execArgv`
 * (`--require tsx/cjs`). Node ignores `--import`/loader ESM flags for a
 * CJS-format worker entry, so `--require` is the only mechanism that works.
 *
 * Composable by design: pass it as `createWorker` to
 * `NodeWorkerBergamotEngine`. Tests execute the real sources with zero build
 * step and never touch `dist/`.
 */
export const createTestNodeWorker = (): Worker =>
	new Worker(path.join(__dirname, '../engine/worker/bergamot.node-worker.ts'), {
		execArgv: ['--require', 'tsx/cjs'],
	});
