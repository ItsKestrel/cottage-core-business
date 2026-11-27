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

/**
 * The address part of a limiter key. IPv4 (and IPv4-mapped IPv6) stays as is; any other IPv6
 * address is cut to its /64, since one home connection holds 2^64 of them.
 */
export function ipGroup(ip: string): string {
	if (!ip.includes(':') || ip.includes('.')) return ip;
	const [head, tail] = ip.toLowerCase().split('::');
	const first = head ? head.split(':') : [];
	const last = tail === undefined ? [] : tail ? tail.split(':') : [];
	const groups =
		tail === undefined
			? first
			: [...first, ...Array(8 - first.length - last.length).fill('0'), ...last];
	return groups
		.slice(0, 4)
		.map((g) => g.replace(/^0+(?=.)/, ''))
		.join(':');
}

/** Per-IP limit, keyed by `${normalizedUsername}|${ipGroup(ip)}`. */
export const loginLimiter = new LoginRateLimiter();
/** IP-independent limit per username, so switching addresses does not dodge the limit. */
export const userLimiter = new LoginRateLimiter({ max: 20 });

/** Both limits together. Use this wherever a password is checked. */
export const loginGuard = {
	isBlocked(username: string, ip: string, now: number): boolean {
		return (
			loginLimiter.isBlocked(`${username}|${ipGroup(ip)}`, now) ||
			userLimiter.isBlocked(username, now)
		);
	},
	recordFailure(username: string, ip: string, now: number): void {
		loginLimiter.recordFailure(`${username}|${ipGroup(ip)}`, now);
		userLimiter.recordFailure(username, now);
	},
	reset(username: string, ip: string): void {
		loginLimiter.reset(`${username}|${ipGroup(ip)}`);
		userLimiter.reset(username);
	}
};
