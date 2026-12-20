import { sha256Hex } from './hash';

const encode = (text: string): ArrayBuffer => {
	const bytes = new TextEncoder().encode(text);
	const buffer = new ArrayBuffer(bytes.byteLength);

	new Uint8Array(buffer).set(bytes);

	return buffer;
};

describe('sha256Hex', () => {
	// Published SHA-256 known-answer vectors (FIPS 180-4 examples) pin algorithm
	// correctness independently of this implementation.
	test('matches published vectors for empty input and "abc"', async () => {
		expect(await sha256Hex(encode(''))).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
		);
		expect(await sha256Hex(encode('abc'))).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);
	});
});
