export interface ModelPlatform {
	fetchRegistry(url: string, signal?: AbortSignal): Promise<unknown>;
	fetchModelFile(
		url: string,
		expectedSha256: string,
		signal?: AbortSignal,
	): Promise<ArrayBuffer>;
}

async function sha256Hex(buffer: ArrayBuffer, crypto: Crypto | undefined): Promise<string> {
	if (crypto?.subtle) {
		const digest = await crypto.subtle.digest('SHA-256', buffer);
		return Array.from(new Uint8Array(digest), (byte) =>
			byte.toString(16).padStart(2, '0'),
		).join('');
	}
	throw new Error('Web Crypto SHA-256 is unavailable in this runtime');
}

async function requestJson(url: string, signal?: AbortSignal) {
	const response = await fetch(url, { credentials: 'omit', signal });
	if (!response.ok) {
		throw new Error(`Request failed (${response.status}) for ${url}`);
	}
	return response.json() as Promise<unknown>;
}

async function requestFile(
	url: string,
	expectedSha256: string,
	signal: AbortSignal | undefined,
	crypto: Crypto | undefined,
) {
	console.log("Request file...", url);
	const response = await fetch(url, { credentials: 'omit', signal });
	if (!response.ok) {
		throw new Error(`Model download failed (${response.status}) for ${url}`);
	}

	const buffer = await response.arrayBuffer();
	if (expectedSha256) {
		const actual = await sha256Hex(buffer, crypto);
		if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
			throw new Error(`SHA-256 mismatch for model file ${url}`);
		}
	}
	return buffer;
}

export class BrowserModelPlatform implements ModelPlatform {
	public fetchRegistry(url: string, signal?: AbortSignal) {
		return requestJson(url, signal);
	}

	public fetchModelFile(url: string, checksum: string, signal?: AbortSignal) {
		return requestFile(url, checksum, signal, globalThis.crypto);
	}
}

export class NodeModelPlatform implements ModelPlatform {
	public fetchRegistry(url: string, signal?: AbortSignal) {
		return requestJson(url, signal);
	}

	public fetchModelFile(url: string, checksum: string, signal?: AbortSignal) {
		const crypto = globalThis.crypto;
		if (!crypto) {
			throw new Error(
				'Node.js Web Crypto is unavailable. Use Node.js 20+ or enable the Web Crypto API.',
			);
		}
		return requestFile(url, checksum, signal, crypto);
	}
}

export function isBrowserRuntime() {
	const runtime = globalThis as typeof globalThis & {
		importScripts?: (...urls: string[]) => void;
	};
	return (
		typeof window !== 'undefined' ||
		(typeof runtime.importScripts === 'function' && typeof self !== 'undefined')
	);
}