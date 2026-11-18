/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { isBrowserRuntime } from './ModelPlatform';

export type BergamotModule = Record<string, any>;

export type BergamotModuleLoaderOptions = {
	glueUrl?: string | URL;
	wasmUrl?: string | URL;
};

export interface BergamotModuleLoader {
	load(options?: BergamotModuleLoaderOptions): Promise<BergamotModule>;
}

const nodeModulePromises = new Map<string, Promise<BergamotModule>>();
let browserModuleState:
	| { key: string; promise: Promise<BergamotModule> }
	| undefined;

function toUrl(value: string | URL | undefined, fallback: URL) {
	if (value === undefined) return fallback;
	if (value instanceof URL) return value;
	if (/^[a-z][a-z\d+.-]*:/i.test(value)) return new URL(value);
	return new URL(value, import.meta.url);
}

function withTimeout<T>(promise: Promise<T>, label: string) {
	return new Promise<T>((resolve, reject) => {
		const timeout = setTimeout(
			() => reject(new Error(`Timed out while initializing ${label}`)),
			30_000,
		);
		promise.then(
			(value) => {
				clearTimeout(timeout);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timeout);
				reject(error);
			},
		);
	});
}

/** Loads the generated classic Emscripten glue without requiring caller paths. */
export class DefaultBergamotModuleLoader implements BergamotModuleLoader {
	private readonly runtime: 'auto' | 'node' | 'browser';

	constructor(runtime: 'auto' | 'node' | 'browser' = 'auto') {
		this.runtime = runtime;
	}

	public load(options: BergamotModuleLoaderOptions = {}) {
		const browser =
			this.runtime === 'browser' ||
			(this.runtime === 'auto' && isBrowserRuntime());
		const glueUrl = toUrl(
			options.glueUrl,
			new URL('../../build/bergamot-translator-worker.js', import.meta.url),
		);
		const wasmUrl = toUrl(
			options.wasmUrl,
			new URL('../../build/bergamot-translator-worker.wasm', import.meta.url),
		);
		const key = `${browser ? 'browser' : 'node'}|${glueUrl.href}|${wasmUrl.href}`;
		if (browser) {
			if (browserModuleState) {
				if (browserModuleState.key !== key) {
					throw new Error(
						'Only one Bergamot WASM configuration can be loaded in a browser context. Use a dedicated worker for an isolated configuration.',
					);
				}
				return browserModuleState.promise;
			}

			const promise = this.loadBrowserModule(
				glueUrl,
				wasmUrl,
			).catch((error: unknown) => {
				browserModuleState = undefined;
				throw error;
			});
			browserModuleState = { key, promise };
			return promise;
		}

		let promise = nodeModulePromises.get(key);
		if (!promise) {
			promise = this.loadNodeModule(
				glueUrl,
				wasmUrl,
			).catch((error: unknown) => {
				nodeModulePromises.delete(key);
				throw error;
			});
			nodeModulePromises.set(key, promise);
		}
		return promise;
	}

	private async loadNodeModule(
		glueUrl: URL,
		wasmUrl: URL,
	) {
		const importNodeModule = (specifier: string) =>
			import(/* @vite-ignore */ /* webpackIgnore: true */ specifier);
		const [fs, vm, nodeCrypto] = (await Promise.all([
			importNodeModule('node:fs/promises'),
			importNodeModule('node:vm'),
			importNodeModule('node:crypto'),
		])) as [
			{
			readFile(path: URL): Promise<Uint8Array>;
			},
			{
			createContext(context: Record<string, unknown>): unknown;
			Script: new (source: string, options?: { filename?: string }) => {
				runInContext(context: unknown): unknown;
			};
			},
			{ webcrypto: Crypto },
		];
		const [source, wasmBytes] = await Promise.all([
			fs.readFile(glueUrl),
			fs.readFile(wasmUrl),
		]);
		const wasmBinary = wasmBytes.buffer.slice(
			wasmBytes.byteOffset,
			wasmBytes.byteOffset + wasmBytes.byteLength,
		) as ArrayBuffer;

		return withTimeout(
			new Promise<BergamotModule>((resolve, reject) => {
				const module: BergamotModule = {
					wasmBinary,
					onRuntimeInitialized: () => resolve(module),
					onAbort: (reason: unknown) => reject(reason),
				};
				const nodeFetch = (input: RequestInfo | URL, init?: RequestInit) => {
					const url = input instanceof Request ? input.url : String(input);
					if (url.startsWith('file:')) {
						return fs.readFile(new URL(url)).then((data) => {
							const body = data.buffer.slice(
								data.byteOffset,
								data.byteOffset + data.byteLength,
							) as ArrayBuffer;
							return new Response(body, {
								status: 200,
								headers: { 'Content-Type': 'application/wasm' },
							});
						});
					}
					return fetch(input, init);
				};
				const context = vm.createContext({
					// Emscripten's classic glue consumes this global before starting WASM.
					// Without it, it attempts fetch("bergamot-translator-worker.wasm") in Node.
					Module: module,
					process: { versions: { node: process.versions.node } },
					__filename: glueUrl.pathname,
					__dirname: new URL('.', glueUrl).pathname,
					WebAssembly,
					TextDecoder,
					TextEncoder,
					URL,
					URLSearchParams,
					Request,
					Response,
					AbortController,
					atob,
					btoa,
					fetch: nodeFetch,
					performance,
					console,
					crypto: globalThis.crypto ?? nodeCrypto.webcrypto,
					queueMicrotask,
					setTimeout,
					clearTimeout,
					setInterval,
					clearInterval,
				});
				try {
					new vm.Script(new TextDecoder().decode(source), {
						filename: glueUrl.href,
					}).runInContext(context);
				} catch (error) {
					reject(error);
				}
			}),
			`Bergamot wasm runtime (${glueUrl.href})`,
		);
	}

	private async loadBrowserModule(
		glueUrl: URL,
		wasmUrl: URL,
	) {
		const response = await fetch(wasmUrl);
		if (!response.ok) {
			throw new Error(`Could not load Bergamot WASM asset: ${wasmUrl.href}`);
		}
		const wasmBinary = await response.arrayBuffer();
		const target = globalThis as typeof globalThis & { Module?: BergamotModule };
		const runtime = globalThis as typeof globalThis & {
			importScripts?: (...urls: string[]) => void;
		};
		if (target.Module) {
			throw new Error(
				'Another Emscripten Module is already installed in this browser context. Load Bergamot in a dedicated worker to isolate it.',
			);
		}

		let module: BergamotModule | undefined;
		return withTimeout(
			new Promise<BergamotModule>((resolve, reject) => {
				const cleanup = () => {
					if (module && target.Module === module) delete target.Module;
				};
				module = {
					wasmBinary,
					onRuntimeInitialized: () => resolve(module!),
					onAbort: (reason: unknown) => {
						cleanup();
						reject(reason);
					},
				};
				target.Module = module;

				try {
					if (typeof runtime.importScripts === 'function') {
						runtime.importScripts(glueUrl.href);
						return;
					}

					if (typeof document === 'undefined') {
						throw new Error('Bergamot browser loader requires a worker or document');
					}
					const script = document.createElement('script');
					script.src = glueUrl.href;
					script.onerror = () => reject(new Error(`Could not load ${glueUrl.href}`));
					document.head.appendChild(script);
				} catch (error) {
					cleanup();
					reject(error);
				}
			}),
			`Bergamot browser runtime (${glueUrl.href})`,
		).catch((error: unknown) => {
			if (module && target.Module === module) delete target.Module;
			throw error;
		});
	}
}

export class NodeBergamotModuleLoader extends DefaultBergamotModuleLoader {
	constructor() {
		super('node');
	}
}

export class BrowserBergamotModuleLoader extends DefaultBergamotModuleLoader {
	constructor() {
		super('browser');
	}
}