export class LoginRateLimiter {
	private readonly max: number;
	private readonly windowMs: number;
	private failures = new Map<string, number[]>();

	constructor(opts: { max?: number; windowMs?: number } = {}) {
		this.max = opts.max ?? 5;
		this.windowMs = opts.windowMs ?? 15 * 60_000;
	}

	private recent(key: string, now: number): number[] {
		const list = (this.failures.get(key) ?? []).filter((t) => now - t <= this.windowMs);
		if (list.length) this.failures.set(key, list);
		else this.failures.delete(key);
		return list;
	}

	isBlocked(key: string, now: number): boolean {
		return this.recent(key, now).length >= this.max;
	}

	recordFailure(key: string, now: number): void {
		const list = this.recent(key, now);
		list.push(now);
		this.failures.set(key, list);
	}

	reset(key: string): void {
		this.failures.delete(key);
	}
}

/** Keyed by `${normalizedUsername}|${ip}`. */
export const loginLimiter = new LoginRateLimiter();
