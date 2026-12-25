import type { Endpoint } from 'comlink';

/**
 * Node.js EventEmitter-style message endpoint. Satisfied by both
 * `worker_threads.Worker` (pool / main side) and `worker_threads.parentPort`
 * (worker side).
 */
export type NodeMessageEndpoint = {
	// Method syntax (not property arrows): `strictFunctionTypes` checks
	// property signatures contravariantly, and the DOM `Transferable` union
	// (OffscreenCanvas, ReadableStream, …) is wider than Node's
	// `worker_threads.Transferable` — which would reject Node's own `Worker`
	// and `parentPort`. Method parameters are checked bivariantly, so both
	// directions pass.
	postMessage(message: unknown, transferList?: readonly Transferable[]): void;
	on(type: string, listener: (data: unknown) => void): unknown;
	off(type: string, listener: (data: unknown) => void): unknown;
	start?: () => void;
};

/**
 * Adapts a Node.js `worker_threads` endpoint to the `postMessage`-style
 * interface Comlink expects on either side of the channel.
 *
 * Mirrors Comlink's own Node adapter (`comlink/dist/esm/node-adapter.mjs`),
 * re-implemented in-house so both distribution trees compile without
 * deep-importing Comlink's `.mjs` internals — CJS `require()` cannot load
 * those on Node.js versions below 22 (`engines: >= 18` must keep working).
 */
export const nodeEndpoint = (nep: NodeMessageEndpoint): Endpoint => {
	const listeners = new WeakMap<
		EventListenerOrEventListenerObject,
		(data: unknown) => void
	>();

	return {
		postMessage: (message: unknown, transferList?: Transferable[]) => {
			nep.postMessage(message, transferList);
		},
		addEventListener: (type, listener) => {
			const wrappedListener = (data: unknown): void => {
				// Node delivers the raw message value; Comlink only reads `ev.data`
				// (and `ev.origin`, which the default `['*']` allow-list ignores).
				const event = { data } as unknown as Event;

				if ('handleEvent' in listener) {
					listener.handleEvent(event);
				} else {
					listener(event);
				}
			};

			nep.on(type, wrappedListener);
			listeners.set(listener, wrappedListener);
		},
		removeEventListener: (type, listener) => {
			const wrappedListener = listeners.get(listener);

			if (!wrappedListener) {
				return;
			}

			nep.off(type, wrappedListener);
			listeners.delete(listener);
		},
		start: nep.start?.bind(nep),
	};
};
