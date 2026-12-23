import { TranslationDirection } from '../types';
import { BergamotModelCapacityError } from './BergamotModelCapacityError';
import {
	BergamotModelAdmissionPlan,
	BergamotModelAdmissionRequest,
	BergamotModelFreedEvent,
	BergamotModelResidencyStatus,
	BergamotModelUsageEvent,
	BergamotResidentModel,
	IBergamotModelResidencyManager,
} from './types';

export type BergamotLruModelResidencyOptions = {
	/** Byte budget for resident models. Omitted or non-finite => no limit. */
	limitBytes?: number;

	/** Clock used for LRU ordering; injectable for deterministic tests. */
	now?: () => number;
};

type ResidentEntry = BergamotResidentModel & {
	lastUsedAt: number;
	sequence: number;
};

const getDirectionKey = ({ from, to }: TranslationDirection): string =>
	JSON.stringify({ from, to });

const normalizeLimit = (limitBytes: number | undefined): number =>
	limitBytes === undefined || !Number.isFinite(limitBytes) || limitBytes < 0
		? Number.POSITIVE_INFINITY
		: limitBytes;

/**
 * Least-recently-used residency manager with an optional byte budget.
 *
 * Without `limitBytes` it never evicts and never rejects admissions, but still
 * tracks residents so it works as the engine's default policy. With a budget,
 * `planAdmission` selects oldest `lastUsedAt` residents first (creation order
 * breaks timestamp ties) and never nominates incoming or protected directions.
 */
export class BergamotLruModelResidencyManager implements IBergamotModelResidencyManager {
	private readonly limitBytes: number;
	private readonly now: () => number;
	private readonly residents = new Map<string, ResidentEntry>();
	private usedBytes = 0;
	private nextSequence = 0;

	constructor(options: BergamotLruModelResidencyOptions = {}) {
		this.limitBytes = normalizeLimit(options.limitBytes);
		this.now = options.now ?? Date.now;
	}

	public planAdmission({
		incoming,
		protectedDirections = [],
	}: BergamotModelAdmissionRequest): BergamotModelAdmissionPlan {
		const incomingKeys = new Set<string>();
		let incomingBytes = 0;

		for (const model of incoming) {
			const key = getDirectionKey(model.direction);
			if (!incomingKeys.has(key)) {
				incomingBytes += model.sizeBytes;
				incomingKeys.add(key);
			}
		}

		const protectedKeys = new Set<string>([
			...incomingKeys,
			...protectedDirections.map(getDirectionKey),
		]);

		let replacedBytes = 0;
		for (const key of incomingKeys) {
			replacedBytes += this.residents.get(key)?.sizeBytes ?? 0;
		}

		const neededBytes =
			this.usedBytes - replacedBytes + incomingBytes - this.limitBytes;

		if (neededBytes <= 0) {
			return { victims: [] };
		}

		const candidates = [...this.residents.entries()]
			.filter(([key]) => !protectedKeys.has(key))
			.sort(
				([, a], [, b]) => a.lastUsedAt - b.lastUsedAt || a.sequence - b.sequence,
			);

		const victims: TranslationDirection[] = [];
		let freedBytes = 0;

		for (const [, entry] of candidates) {
			if (freedBytes >= neededBytes) {
				break;
			}
			victims.push(entry.direction);
			freedBytes += entry.sizeBytes;
		}

		if (freedBytes < neededBytes) {
			throw new BergamotModelCapacityError({
				limitBytes: this.limitBytes,
				usedBytes: this.usedBytes,
				incomingBytes,
			});
		}

		return { victims };
	}

	public recordLoaded(models: readonly BergamotResidentModel[]): void {
		const loadedAt = this.now();

		for (const model of models) {
			const key = getDirectionKey(model.direction);
			const previous = this.residents.get(key);

			if (previous) {
				this.usedBytes -= previous.sizeBytes;
			}

			this.usedBytes += model.sizeBytes;
			this.residents.set(key, {
				direction: model.direction,
				sizeBytes: model.sizeBytes,
				lastUsedAt: loadedAt,
				sequence: this.nextSequence,
			});
			this.nextSequence += 1;
		}
	}

	public recordFreed({ directions }: BergamotModelFreedEvent): void {
		for (const direction of directions) {
			const key = getDirectionKey(direction);
			const entry = this.residents.get(key);

			if (!entry) {
				continue;
			}

			this.residents.delete(key);
			this.usedBytes -= entry.sizeBytes;
		}
	}

	public recordUsed({ directions }: BergamotModelUsageEvent): void {
		const usedAt = this.now();

		for (const direction of directions) {
			const entry = this.residents.get(getDirectionKey(direction));

			if (!entry) {
				continue;
			}

			entry.lastUsedAt = usedAt;
			entry.sequence = this.nextSequence;
			this.nextSequence += 1;
		}
	}

	public reset(): void {
		this.residents.clear();
		this.usedBytes = 0;
		this.nextSequence = 0;
	}

	public getStatus(): BergamotModelResidencyStatus {
		const residents = [...this.residents.values()]
			.sort((a, b) => {
				const aKey = getDirectionKey(a.direction);
				const bKey = getDirectionKey(b.direction);
				return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
			})
			.map(({ direction, sizeBytes }) => ({
				direction: { from: direction.from, to: direction.to },
				sizeBytes,
			}));

		return {
			limitBytes: this.limitBytes,
			usedBytes: this.usedBytes,
			residents,
		};
	}
}
