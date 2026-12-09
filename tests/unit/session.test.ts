import { AREAS } from '../../src/lib/areas';
import { eq } from 'drizzle-orm';
import { sessions, users } from '../../src/lib/core/db/schema';
import {
	LoginRateLimiter,
	loginGuard,
	ipGroup,
	loginLimiter,
	userLimiter
} from '../../src/lib/server/auth/rate-limit';
import {
	createSession,
	deviceLabel,
	invalidateSession,
	isBakingPath,
	listSessions,
	lockSession,
	touchBakingSession,
	unlockWithPin,
	validateSessionToken
} from '../../src/lib/server/auth/session';
import { createOwner, disableUser, createUser } from '../../src/lib/server/users';
import { openDb, type AppDb } from '../../src/lib/server/db';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = 1_700_000_000_000;
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';

async function setup() {
	const db = openDb(':memory:');
	const user = await createOwner(db, {
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC'
	});
	const { token, session } = createSession(db, user.id, { userAgent: UA, now: T0 });
	return { db, user, token, session };
}
const opts = (now: number, autoLockMinutes = 5) => ({
	now,
	autoLockMinutes,
	bakingLockMinutes: 60,
	area: 'app' as const
});
const bake = (now: number, bakingLockMinutes = 60) => ({
	now,
	autoLockMinutes: 5,
	bakingLockMinutes,
	area: 'baking' as const
});

it('create then validate returns user, unlocked; raw token not stored', async () => {
	const { db, user, token, session } = await setup();
	expect(session.id).not.toBe(token);
	expect((await db.select().from(sessions).get())!.id).toBe(session.id);
	const r = await validateSessionToken(db, token, opts(T0 + 1000));
	expect(r!.user.id).toBe(user.id);
	expect(r!.session.locked).toBe(false);
	expect(r!.session.deviceLabel).toBe('Chrome on Windows');
	expect(await validateSessionToken(db, 'bogus', opts(T0))).toBeNull();
});

it('auto-locks after idle and stays locked', async () => {
	const { db, token } = await setup();
	expect((await validateSessionToken(db, token, opts(T0 + 6 * MIN)))!.session.locked).toBe(true);
	expect((await validateSessionToken(db, token, opts(T0 + 7 * MIN)))!.session.locked).toBe(true);
	const row = (await db.select().from(sessions).get())!;
	expect(row.lastSeenAt).toBe(T0);
});

it('expired session returns null and row is deleted', async () => {
	const { db, token } = await setup();
	expect(await validateSessionToken(db, token, opts(T0 + 31 * DAY))).toBeNull();
	expect(await db.select().from(sessions).all()).toHaveLength(0);
});

it('activity renews expiry when within renew window', async () => {
	const { db, token } = await setup();
	const now = T0 + 20 * DAY;
	const r = await validateSessionToken(db, token, opts(now, 60 * 24 * 40));
	expect(r!.session.expiresAt).toBe(now + 30 * DAY);
	expect(r!.session.lastSeenAt).toBe(now);
});

it('does not write lastSeenAt more often than every minute', async () => {
	const { db, token } = await setup();
	await validateSessionToken(db, token, opts(T0 + 30_000));
	expect((await db.select().from(sessions).get())!.lastSeenAt).toBe(T0);
});

it('wrong PIN 4 times then signed_out on 5th', async () => {
	const { db, token, session } = await setup();
	lockSession(db, session.id, T0);
	for (let i = 0; i < 4; i++) expect(await unlockWithPin(db, session.id, '0000', T0)).toBe('wrong');
	expect(await unlockWithPin(db, session.id, '0000', T0)).toBe('signed_out');
	expect(await validateSessionToken(db, token, opts(T0))).toBeNull();
});

it('correct PIN after wrong attempts unlocks and resets counter', async () => {
	const { db, token, session } = await setup();
	lockSession(db, session.id, T0);
	for (let i = 0; i < 4; i++) await unlockWithPin(db, session.id, '0000', T0);
	expect(await unlockWithPin(db, session.id, '1234', T0 + MIN)).toBe('unlocked');
	const row = (await db.select().from(sessions).where(eq(sessions.id, session.id)).get())!;
	expect(row.failedPinAttempts).toBe(0);
	expect(row.lockedAt).toBeNull();
	expect(row.lastSeenAt).toBe(T0 + MIN);
	expect((await validateSessionToken(db, token, opts(T0 + MIN)))!.session.locked).toBe(false);
});

it('unlockWithPin on missing session or user without PIN is signed_out', async () => {
	const { db, session } = await setup();
	expect(await unlockWithPin(db, 'nope', '1234', T0)).toBe('signed_out');
	const helper = await createUser(db, {
		username: 'helper1',
		displayName: 'H',
		password: 'password123',
		areas: ['selling']
	});
	const h = createSession(db, helper.id, { userAgent: UA, now: T0 });
	expect(await unlockWithPin(db, h.session.id, '1234', T0)).toBe('signed_out');
	expect(await validateSessionToken(db, h.token, opts(T0))).toBeNull();
	expect(
		await db.select().from(sessions).where(eq(sessions.id, h.session.id)).get()
	).toBeUndefined();
	expect(await db.select().from(sessions).where(eq(sessions.id, session.id)).get()).toBeDefined();
});

it('invalidateSession invalidates token', async () => {
	const { db, token, session } = await setup();
	invalidateSession(db, session.id);
	expect(await validateSessionToken(db, token, opts(T0))).toBeNull();
});

it('disabling the user invalidates the token', async () => {
	const { db, token } = await setup();
	await createUser(db, {
		username: 'owner2',
		displayName: 'O',
		password: 'password123',
		areas: [...AREAS]
	});
	const { user } = (await validateSessionToken(db, token, opts(T0)))!;
	disableUser(db, user.id);
	expect(await validateSessionToken(db, token, opts(T0))).toBeNull();
});

it('listSessions returns newest lastSeenAt first with user names', async () => {
	const { db, user } = await setup();
	createSession(db, user.id, { userAgent: 'x', now: T0 + 5000 });
	const list = listSessions(db, T0 + 6000);
	expect(list.map((s) => s.deviceLabel)).toEqual(['Unknown device', 'Chrome on Windows']);
	expect(list[0]).toMatchObject({ username: 'quinn', displayName: 'Quinn' });
});

it('listSessions excludes expired sessions and sessions of disabled users', async () => {
	const { db, user } = await setup();
	const helper = await createUser(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'helperpass1',
		areas: ['selling']
	});
	const gone = createSession(db, helper.id, { userAgent: 'x', now: T0 });
	// Disabled by direct write so its session row survives (disableUser would delete it).
	await db.update(users).set({ disabledAt: T0 }).where(eq(users.id, helper.id)).run();
	const now = T0 + 31 * DAY;
	const fresh = createSession(db, user.id, { userAgent: UA, now });
	const ids = listSessions(db, now).map((s) => s.id);
	expect(ids).toEqual([fresh.session.id]);
	expect(ids).not.toContain(gone.session.id);
});

it('rate limiter blocks after 5 failures, expires, and resets', () => {
	const l = new LoginRateLimiter();
	for (let i = 0; i < 4; i++) l.recordFailure('k', T0);
	expect(l.isBlocked('k', T0)).toBe(false);
	l.recordFailure('k', T0);
	expect(l.isBlocked('k', T0)).toBe(true);
	expect(l.isBlocked('k', T0 + 15 * MIN)).toBe(true);
	expect(l.isBlocked('k', T0 + 15 * MIN + 1)).toBe(false);
	l.recordFailure('k2', T0);
	for (let i = 0; i < 5; i++) l.recordFailure('k2', T0);
	l.reset('k2');
	expect(l.isBlocked('k2', T0)).toBe(false);
});

it('ipGroup keeps IPv4 and mapped IPv4, groups IPv6 by /64', () => {
	expect(ipGroup('1.2.3.4')).toBe('1.2.3.4');
	expect(ipGroup('::ffff:1.2.3.4')).toBe('::ffff:1.2.3.4');
	expect(ipGroup('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2');
	expect(ipGroup('2001:db8:1:2::1')).toBe('2001:db8:1:2');
	expect(ipGroup('2001:DB8:0:0:0:0:0:5')).toBe('2001:db8:0:0');
	expect(ipGroup('2001:db8::1')).toBe('2001:db8:0:0');
	expect(ipGroup('::1')).toBe('0:0:0:0');
});

it('loginGuard: one IPv6 /64 shares a per-IP bucket', () => {
	loginGuard.reset('v6user', '2001:db8:1:2::1');
	for (let i = 0; i < 5; i++) loginGuard.recordFailure('v6user', `2001:db8:1:2::${i + 10}`, T0);
	expect(loginGuard.isBlocked('v6user', '2001:db8:1:2:ffff::9', T0)).toBe(true);
	expect(loginGuard.isBlocked('v6user', '2001:db8:1:3::1', T0)).toBe(false);
	loginGuard.reset('v6user', '2001:db8:1:2::1');
	expect(loginGuard.isBlocked('v6user', '2001:db8:1:2::1', T0)).toBe(false);
});

it('loginGuard: IPv4 buckets stay per address', () => {
	loginGuard.reset('v4user', '9.9.9.1');
	for (let i = 0; i < 5; i++) loginGuard.recordFailure('v4user', '9.9.9.1', T0);
	expect(loginGuard.isBlocked('v4user', '9.9.9.1', T0)).toBe(true);
	expect(loginGuard.isBlocked('v4user', '9.9.9.2', T0)).toBe(false);
	expect(loginLimiter.isBlocked('v4user|9.9.9.1', T0)).toBe(true);
	loginGuard.reset('v4user', '9.9.9.1');
});

it('loginGuard: 20 failures from 20 different IPs lock the username', () => {
	for (let i = 0; i < 19; i++) loginGuard.recordFailure('spray', `10.0.0.${i}`, T0);
	expect(loginGuard.isBlocked('spray', '10.0.1.1', T0)).toBe(false);
	loginGuard.recordFailure('spray', '10.0.0.19', T0);
	expect(loginGuard.isBlocked('spray', '10.0.1.1', T0)).toBe(true);
	expect(loginGuard.isBlocked('other', '10.0.1.1', T0)).toBe(false);
	expect(loginGuard.isBlocked('spray', '10.0.1.1', T0 + 15 * MIN + 1)).toBe(false);
	loginGuard.reset('spray', '10.0.1.1');
	expect(loginGuard.isBlocked('spray', '10.0.1.1', T0)).toBe(false);
	expect(userLimiter.isBlocked('spray', T0)).toBe(false);
});

it('deviceLabel', () => {
	expect(
		deviceLabel(
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'
		)
	).toBe('Safari on iPhone');
	expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36')).toBe(
		'Chrome on Android'
	);
	expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120')).toBe(
		'Edge on Windows'
	);
	expect(
		deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15) Gecko/20100101 Firefox/120.0')
	).toBe('Firefox on Mac');
	expect(deviceLabel('')).toBe('Unknown device');
});

it('continuous use with 1 minute auto-lock never locks, idle then locks', async () => {
	const { db, token } = await setup();
	for (const s of [40, 80, 120])
		expect((await validateSessionToken(db, token, opts(T0 + s * 1000, 1)))!.session.locked).toBe(
			false
		);
	expect(
		(await validateSessionToken(db, token, opts(T0 + 120_000 + 61_000, 1)))!.session.locked
	).toBe(true);
});

describe('baking area', () => {
	const row = async (db: Awaited<ReturnType<typeof setup>>['db']) =>
		(await db.select().from(sessions).get())!;

	// App activity 10 min ago (past the 5-minute main lock), baking activity just over 1 min ago
	// (past the 1-minute write throttle, so the write is due).
	async function bakingMidway() {
		const s = await setup();
		const now = T0 + 10 * MIN;
		await s.db
			.update(sessions)
			.set({ bakingSeenAt: now - MIN - 1000 })
			.run();
		return { ...s, now };
	}

	it('the baking view keeps working past the main auto-lock', async () => {
		const s = await bakingMidway();
		const r = (await validateSessionToken(s.db, s.token, bake(s.now, 60)))!;
		expect(r.session.locked).toBe(false);
		expect((await row(s.db)).bakingSeenAt).toBe(s.now);
		expect((await row(s.db)).lastSeenAt).toBe(T0);
		expect((await row(s.db)).lockedAt).toBeNull();
	});

	it('leaving the baking view checks the main auto-lock', async () => {
		const s = await bakingMidway();
		expect((await validateSessionToken(s.db, s.token, opts(s.now)))!.session.locked).toBe(true);
	});

	it('baking time never counts as app activity', async () => {
		const s = await setup();
		for (const m of [1, 20, 40])
			expect((await validateSessionToken(s.db, s.token, bake(T0 + m * MIN)))!.session.locked).toBe(
				false
			);
		expect((await row(s.db)).bakingSeenAt).toBe(T0 + 40 * MIN);
		expect((await row(s.db)).lastSeenAt).toBe(T0);
		expect((await validateSessionToken(s.db, s.token, opts(T0 + 41 * MIN)))!.session.locked).toBe(
			true
		);
	});

	it('0 means the baking view never locks', async () => {
		const s = await setup();
		const now = T0 + 1000 * MIN;
		expect((await validateSessionToken(s.db, s.token, bake(now, 0)))!.session.locked).toBe(false);
		expect((await row(s.db)).bakingSeenAt).toBe(now);
		expect((await validateSessionToken(s.db, s.token, opts(now + 1000)))!.session.locked).toBe(
			true
		);
	});

	it('the baking view locks after its own time', async () => {
		const s = await setup();
		const now = T0 + 31 * MIN;
		expect((await validateSessionToken(s.db, s.token, bake(now, 30)))!.session.locked).toBe(true);
		expect((await row(s.db)).lockedAt).toBe(now);
		expect((await row(s.db)).bakingSeenAt).toBeNull();
		// Still inside its own time: not locked.
		const t = await setup();
		expect(
			(await validateSessionToken(t.db, t.token, bake(T0 + 29 * MIN, 30)))!.session.locked
		).toBe(false);
	});

	it('recent app activity also keeps the baking view open', async () => {
		const s = await setup();
		await s.db
			.update(sessions)
			.set({ bakingSeenAt: T0 - 100 * MIN })
			.run();
		expect(
			(await validateSessionToken(s.db, s.token, bake(T0 + 20 * MIN, 30)))!.session.locked
		).toBe(false);
	});

	it('a locked session stays locked in the baking view', async () => {
		const s = await setup();
		lockSession(s.db, s.session.id, T0 + MIN);
		const r = (await validateSessionToken(s.db, s.token, bake(T0 + 2 * MIN, 0)))!;
		expect(r.session.locked).toBe(true);
		expect((await row(s.db)).bakingSeenAt).toBeNull();
		expect((await row(s.db)).lastSeenAt).toBe(T0);
	});

	it('baking writes are throttled like lastSeenAt', async () => {
		const s = await setup();
		await validateSessionToken(s.db, s.token, bake(T0 + 2 * MIN));
		await validateSessionToken(s.db, s.token, bake(T0 + 2 * MIN + 30_000));
		expect((await row(s.db)).bakingSeenAt).toBe(T0 + 2 * MIN);
		// With a 1-minute baking lock, a write is due after 30s.
		await validateSessionToken(s.db, s.token, bake(T0 + 2 * MIN + 31_000, 1));
		expect((await row(s.db)).bakingSeenAt).toBe(T0 + 2 * MIN + 31_000);
	});

	it('the baking area still renews expiry and never writes lastSeenAt', async () => {
		const s = await setup();
		const now = T0 + 20 * DAY;
		await s.db
			.update(sessions)
			.set({ bakingSeenAt: now - MIN * 2 })
			.run();
		const r = (await validateSessionToken(s.db, s.token, bake(now)))!;
		expect(r.renewed).toBe(true);
		expect(r.session.expiresAt).toBe(now + 30 * DAY);
		expect((await row(s.db)).lastSeenAt).toBe(T0);
	});

	it('touchBakingSession sets bakingSeenAt only, never on a locked session', async () => {
		const a = await setup();
		touchBakingSession(a.db, a.session.id, T0 + 3 * MIN);
		expect((await row(a.db)).bakingSeenAt).toBe(T0 + 3 * MIN);
		expect((await row(a.db)).lastSeenAt).toBe(T0);
		const b = await setup();
		lockSession(b.db, b.session.id, T0);
		touchBakingSession(b.db, b.session.id, T0 + 3 * MIN);
		expect((await row(b.db)).bakingSeenAt).toBeNull();
	});

	it('isBakingPath', () => {
		expect(isBakingPath('/make')).toBe(true);
		expect(isBakingPath('/make/abc')).toBe(true);
		expect(isBakingPath('/make/keepalive')).toBe(true);
		expect(isBakingPath('/make/abc/session')).toBe(true);
		expect(isBakingPath('/make/abc/__data.json')).toBe(true);
		expect(isBakingPath('/maker')).toBe(false);
		expect(isBakingPath('/makes/x')).toBe(false);
		expect(isBakingPath('/recipes/make')).toBe(false);
		expect(isBakingPath('/bake/abc')).toBe(false);
		expect(isBakingPath('/')).toBe(false);
	});
});

it('a passive check of an idle session neither locks it nor moves lastSeenAt', async () => {
	const { db, token, session } = await setup();
	// Idle past the 5-minute lock, and close enough to expiry that activity would renew it.
	const now = T0 + 20 * DAY;
	const r = await validateSessionToken(db, token, { ...opts(now), passive: true });
	expect(r!.session.locked).toBe(false);
	expect(r!.renewed).toBe(false);
	const row = (await db.select().from(sessions).where(eq(sessions.id, session.id)).get())!;
	expect(row.lockedAt).toBeNull();
	expect(row.lastSeenAt).toBe(T0);
	expect(row.bakingSeenAt).toBeNull();
	expect(row.expiresAt).toBe(session.expiresAt);
	// The same check without passive locks it.
	expect((await validateSessionToken(db, token, opts(now)))!.session.locked).toBe(true);
});
