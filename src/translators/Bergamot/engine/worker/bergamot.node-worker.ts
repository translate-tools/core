import { parentPort } from 'node:worker_threads';

import * as Comlink from 'comlink';

import { BergamotEngine } from '../BergamotEngine';
import { nodeEndpoint } from './nodeEndpoint';

if (!parentPort) {
	throw new Error('bergamot.node-worker.ts must run inside a worker thread');
}

const engine = new BergamotEngine();

Comlink.expose(engine, nodeEndpoint(parentPort));
