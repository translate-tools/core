export type BergamotModelCapacityErrorDetails = {
	limitBytes: number;
	usedBytes: number;
	incomingBytes: number;
};

/**
 * Thrown by a residency manager when an incoming model set cannot fit into the
 * memory budget even after evicting every unprotected resident model.
 */
export class BergamotModelCapacityError extends Error {
	public readonly code = 'BERGAMOT_MODEL_CAPACITY_EXCEEDED';
	public readonly limitBytes: number;
	public readonly usedBytes: number;
	public readonly incomingBytes: number;

	constructor(details: BergamotModelCapacityErrorDetails) {
		super(
			`Cannot admit translation models: requested ${details.incomingBytes} bytes, ` +
				`${details.usedBytes} bytes resident, limit is ${details.limitBytes} bytes`,
		);
		this.name = 'BergamotModelCapacityError';
		this.limitBytes = details.limitBytes;
		this.usedBytes = details.usedBytes;
		this.incomingBytes = details.incomingBytes;
	}
}
