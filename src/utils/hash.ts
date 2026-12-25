// Runtime reality diverges from type declarations (insecure browser origins, jsdom);
// probe through an honestly optional view instead of trusting declared globals.
const runtimeCrypto = globalThis as unknown as { crypto?: Crypto };

/**
 * Computes the lower-case hex SHA-256 digest of `buffer`.
 *
 * Returns `undefined` when the platform lacks `crypto.subtle`, letting callers
 * decide how to degrade (warn-and-skip, throw, etc.).
 */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string | undefined> {
	const subtle = runtimeCrypto.crypto?.subtle;

	if (!subtle) {
		return undefined;
	}

	const digest = await subtle.digest('SHA-256', buffer);

	return Array.from(new Uint8Array(digest))
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}
