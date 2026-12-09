import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { sessions, users } from '../../core/db/schema';
import { getUser, type User } from '../../core/users';
import { verifySecret } from './password';

export const SESSION_COOKIE = 'session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const RENEW_WITHIN_MS = 15 * 24 * 60 * 60_000;
export const LAST_SEEN_WRITE_MS = 60_000;
export const MAX_PIN_ATTEMPTS = 5;

export type SessionInfo = {
	id: string;
	userId: string;
	deviceLabel: string;
	createdAt: number;
	lastSeenAt: number;
	expiresAt: number;
	locked: boolean;
	/** In Selling mode: everything but /sell needs the PIN at /sell/exit. */
	selling: boolean;
};

type Row = typeof sessions.$inferSelect;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function toInfo(r: Row): SessionInfo {
	return {
		id: r.id,
		userId: r.userId,
		deviceLabel: r.deviceLabel,
		createdAt: r.createdAt,
		lastSeenAt: r.lastSeenAt,
		expiresAt: r.expiresAt,
		locked: r.lockedAt !== null,
		selling: r.sellingAt !== null
	};
}

export function deviceLabel(userAgent: string): string {
	const ua = userAgent ?? '';
	const browser = /Edg(e|A|iOS)?\//.test(ua)
		? 'Edge'
		: /OPR\/|Opera/.test(ua)
			? 'Opera'
			: /Firefox\/|FxiOS\//.test(ua)
				? 'Firefox'
				: /Chrome\/|CriOS\//.test(ua)
					? 'Chrome'
					: /Safari\//.test(ua)
						? 'Safari'
						: null;
	const os = /iPhone/.test(ua)
		? 'iPhone'
		: /iPad/.test(ua)
			? 'iPad'
			: /Android/.test(ua)
				? 'Android'
				: /Windows/.test(ua)
					? 'Windows'
					: /Macintosh|Mac OS X/.test(ua)
						? 'Mac'
						: /CrOS/.test(ua)
							? 'ChromeOS'
							: /Linux/.test(ua)
								? 'Linux'
								: null;
	if (browser && os) return `${browser} on ${os}`;
	return browser ?? os ?? 'Unknown device';
}

export function createSession(
	db: AppDb,
	userId: string,
	opts: { userAgent: string; now: number }
): { token: string; session: SessionInfo } {
	const token = randomBytes(32).toString('base64url');
	const row = db
		.insert(sessions)
		.values({
			id: hashToken(token),
			userId,
			deviceLabel: deviceLabel(opts.userAgent),
			userAgent: opts.userAgent.slice(0, 500),
			createdAt: opts.now,
			lastSeenAt: opts.now,
			expiresAt: opts.now + SESSION_TTL_MS
		})
		.returning()
		.get();
	return { token, session: toInfo(row) };
}

export { isBakingPath } from '../../bake-path';

export type SessionArea = 'app' | 'baking';

/**
 * Two areas, two idle clocks:
 * - 'app' locks after `autoLockMinutes` without app activity (`lastSeenAt`). Baking activity
 *   never counts, so leaving the baking view after a long bake asks for the PIN.
 * - 'baking' locks after `bakingLockMinutes` (0 = never) without any activity, and records
 *   only `bakingSeenAt`.
 * A `passive` check (background sync) only reads: no idle lock, no activity write, no renewal.
 */
export async function validateSessionToken(
	db: AppDb,
	token: string,
	opts: {
		now: number;
		autoLockMinutes: number;
		bakingLockMinutes: number;
		area: SessionArea;
		passive?: boolean;
	}
): Promise<{ session: SessionInfo; user: User; renewed: boolean } | null> {
	const { now } = opts;
	const id = hashToken(token);
	const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
	if (!row) return null;
	if (row.expiresAt <= now) {
		db.delete(sessions).where(eq(sessions.id, id)).run();
		return null;
	}
	const user = await getUser(db, row.userId);
	if (!user || user.disabled) return null;

	// A locked session stays locked, and a passive check only reads: no activity update, no expiry extension.
	if (row.lockedAt !== null || opts.passive) return { session: toInfo(row), user, renewed: false };

	const baking = opts.area === 'baking';
	const lockMs = (baking ? opts.bakingLockMinutes : opts.autoLockMinutes) * 60_000;
	const idleFrom = baking ? Math.max(row.lastSeenAt, row.bakingSeenAt ?? 0) : row.lastSeenAt;
	// A baking lock of 0 means never; the app lock always applies.
	if ((!baking || lockMs > 0) && now - idleFrom > lockMs) {
		const locked = db
			.update(sessions)
			.set({ lockedAt: now })
			.where(eq(sessions.id, id))
			.returning()
			.get();
		return { session: toInfo(locked), user, renewed: false };
	}

	const patch: Partial<Row> = {};
	const throttle =
		baking && lockMs === 0 ? LAST_SEEN_WRITE_MS : Math.min(LAST_SEEN_WRITE_MS, lockMs / 2);
	if (baking) {
		if (now - (row.bakingSeenAt ?? 0) > throttle) patch.bakingSeenAt = now;
	} else if (now - row.lastSeenAt > throttle) patch.lastSeenAt = now;
	if (row.expiresAt - now < RENEW_WITHIN_MS) patch.expiresAt = now + SESSION_TTL_MS;
	if (Object.keys(patch).length) {
		const updated = db.update(sessions).set(patch).where(eq(sessions.id, id)).returning().get();
		return { session: toInfo(updated), user, renewed: patch.expiresAt !== undefined };
	}
	return { session: toInfo(row), user, renewed: false };
}

/** Records client activity. Never touches a locked session. */
export function touchSession(db: AppDb, id: string, now: number): void {
	db.update(sessions)
		.set({ lastSeenAt: now })
		.where(and(eq(sessions.id, id), isNull(sessions.lockedAt)))
		.run();
}

/** Records client activity in the baking view only. Never touches a locked session. */
export function touchBakingSession(db: AppDb, id: string, now: number): void {
	db.update(sessions)
		.set({ bakingSeenAt: now })
		.where(and(eq(sessions.id, id), isNull(sessions.lockedAt)))
		.run();
}

export function lockSession(db: AppDb, id: string, now: number): void {
	db.update(sessions).set({ lockedAt: now }).where(eq(sessions.id, id)).run();
}

/** Puts the session in Selling mode. Keeps the first time when it is already selling. */
export function enterSelling(db: AppDb, id: string, now: number): void {
	db.update(sessions)
		.set({ sellingAt: now })
		.where(and(eq(sessions.id, id), isNull(sessions.sellingAt)))
		.run();
}

/** Takes the session out of Selling mode. Call only after the PIN was checked. */
export function leaveSelling(db: AppDb, id: string): void {
	db.update(sessions).set({ sellingAt: null }).where(eq(sessions.id, id)).run();
}

export async function unlockWithPin(
	db: AppDb,
	id: string,
	pin: string,
	now: number
): Promise<'unlocked' | 'wrong' | 'signed_out'> {
	const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
	if (!row) return 'signed_out';
	const u = db.select({ pinHash: users.pinHash }).from(users).where(eq(users.id, row.userId)).get();
	if (!u || !u.pinHash) {
		db.delete(sessions).where(eq(sessions.id, id)).run();
		return 'signed_out';
	}

	if (await verifySecret(u.pinHash, pin)) {
		db.update(sessions)
			.set({ lockedAt: null, failedPinAttempts: 0, lastSeenAt: now })
			.where(eq(sessions.id, id))
			.run();
		return 'unlocked';
	}
	// Re-read the counter after the async verify so concurrent attempts all count.
	const current = db.select().from(sessions).where(eq(sessions.id, id)).get();
	if (!current) return 'signed_out';
	const attempts = current.failedPinAttempts + 1;
	if (attempts >= MAX_PIN_ATTEMPTS) {
		db.delete(sessions).where(eq(sessions.id, id)).run();
		return 'signed_out';
	}
	db.update(sessions).set({ failedPinAttempts: attempts }).where(eq(sessions.id, id)).run();
	return 'wrong';
}

export function pinAttemptsRemaining(db: AppDb, id: string): number {
	const row = db
		.select({ n: sessions.failedPinAttempts })
		.from(sessions)
		.where(eq(sessions.id, id))
		.get();
	return Math.max(0, MAX_PIN_ATTEMPTS - (row?.n ?? 0));
}

export function invalidateSession(db: AppDb, id: string): void {
	db.delete(sessions).where(eq(sessions.id, id)).run();
}

export function listSessions(
	db: AppDb,
	now: number = Date.now()
): (SessionInfo & { username: string; displayName: string })[] {
	return db
		.select({ s: sessions, username: users.username, displayName: users.displayName })
		.from(sessions)
		.innerJoin(users, eq(sessions.userId, users.id))
		.where(and(gt(sessions.expiresAt, now), isNull(users.disabledAt)))
		.orderBy(desc(sessions.lastSeenAt))
		.all()
		.map((r) => ({ ...toInfo(r.s), username: r.username, displayName: r.displayName }));
}
