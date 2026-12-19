import * as Comlink from 'comlink';

import { BergamotEngine } from '../BergamotEngine';

const engine = new BergamotEngine();

Comlink.expose(engine);
