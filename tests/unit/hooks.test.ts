import { createSession, lockSession, touchSession } from '../../src/lib/server/auth/session';
import { eq } from 'drizzle-orm';
import { sessions, settings } from '../../src/lib/core/db/schema';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { POST as keepalive } from '../../src/routes/keepalive/+server';
import { POST as makeKeepalive } from '../../src/routes/make/keepalive/+server';
import { setRestoring } from '../../src/lib/server/backup/flags';
import { handle } from '../../src/hooks.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

function call(path: string, token?: string, method = 'GET') {
	const jar = new Map<string, string>();
	const opts = new Map<string, any>();
	if (token) jar.set('session', token);
	const event = {
		url: new URL(`http://localhost${path}`),
		request: new Request(`http://localhost${path}`, { method }),
		cookies: {
			get: (k: string) => jar.get(k),
			set: (k: string, v: string, o?: unknown) => {
				jar.set(k, v);
				opts.set(k, o);
			},
			delete: (k: string) => void jar.delete(k)
		},
		locals: {}
	};
	const resolve = vi.fn(async () => new Response('ok'));
	const res = (handle as any)({ event, resolve }) as Promise<Response>;
	return { res, jar, resolve, opts, event };
}

let ownerId: string;
let helperId: string;
beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'quinn',
			displayName: 'Quinn',
			password: 'password123',
			pin: '1234',
			businessName: 'Quinn Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	helperId = (
		await createUser(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'helperpass1',
			areas: ['selling']
		})
	).id;
	await setPin(db, helperId, '5678');
});

it('locked owner requesting / is redirected (303) to /unlock', async () => {
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	lockSession(db, session.id, Date.now());
	const thrown = await call('/', token).res.catch((e) => e);
	expect(thrown).toMatchObject({ status: 303, location: '/unlock' });
});

it('a locked GET of a baking page is sent to /unlock with a return target', async () => {
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	lockSession(db, session.id, Date.now());
	const thrown = await call('/make/abc/session?from=scratch&batches=1%201%2F2', token).res.catch(
		(e) => e
	);
	expect(thrown).toMatchObject({
		status: 303,
		location:
			'/unlock?returnTo=' + encodeURIComponent('/make/abc/session?from=scratch&batches=1+1%2F2')
	});
});

it('a Selling-only user requesting /settings is told they have no access', async () => {
	const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
	const thrown = await call('/settings', token).res.catch((e) => e);
	expect(thrown).toMatchObject({
		status: 403,
		body: {
			message: "You don't have access to this",
			detail: 'Settings is part of Admin. An Admin can give you access in Settings › Users.',
			back: { href: '/sell', label: 'Selling' }
		}
	});
});

it('a Kitchen-only user requesting /expenses is told which area it is part of', async () => {
	const cook = await createUser(db, {
		username: 'cook',
		displayName: 'Cook',
		password: 'cookpass123',
		areas: ['kitchen']
	});
	await setPin(db, cook.id, '2468');
	const { token } = createSession(db, cook.id, { userAgent: '', now: Date.now() });
	const thrown = await call('/expenses', token).res.catch((e) => e);
	expect(thrown).toMatchObject({
		status: 403,
		body: {
			message: "You don't have access to this",
			detail: 'Expenses is part of Money. An Admin can give you access in Settings › Users.',
			back: { href: '/', label: 'Home' }
		}
	});
});

describe('the decoded path is what is checked', () => {
	async function cookToken() {
		const cook = await createUser(db, {
			username: 'cook',
			displayName: 'Cook',
			password: 'cookpass123',
			areas: ['kitchen']
		});
		await setPin(db, cook.id, '2468');
		return createSession(db, cook.id, { userAgent: '', now: Date.now() }).token;
	}

	it('an encoded /expenses is refused as Expenses', async () => {
		const token = await cookToken();
		for (const [path, method] of [
			['/%65xpenses', 'GET'],
			['/%65xpenses/new', 'POST']
		]) {
			const { res, resolve } = call(path, token, method);
			expect(await res.catch((e) => e)).toMatchObject({
				status: 403,
				body: {
					detail: 'Expenses is part of Money. An Admin can give you access in Settings › Users.'
				}
			});
			expect(resolve).not.toHaveBeenCalled();
		}
	});

	it('an encoded /settings/users post is refused as Settings', async () => {
		const token = await cookToken();
		const { res, resolve } = call('/%73ettings/users', token, 'POST');
		expect(await res.catch((e) => e)).toMatchObject({
			status: 403,
			body: {
				detail: 'Settings is part of Admin. An Admin can give you access in Settings › Users.'
			}
		});
		expect(resolve).not.toHaveBeenCalled();
	});

	it('an encoded allowed path still opens', async () => {
		const token = await cookToken();
		const { res, resolve } = call('/r%65cipes', token);
		await res;
		expect(resolve).toHaveBeenCalled();
	});

	it('a malformed path is a bad request', async () => {
		const token = await cookToken();
		const { res, resolve } = call('/%E0%A4%A', token);
		expect(await res.catch((e) => e)).toMatchObject({ status: 400 });
		expect(resolve).not.toHaveBeenCalled();
	});
});

it('a Selling-only user requesting /orders goes back to Selling', async () => {
	const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
	const thrown = await call('/orders', token).res.catch((e) => e);
	expect(thrown.body.back).toEqual({ href: '/sell', label: 'Selling' });
});

it('a Selling-only user requesting a page with no area gets no detail line', async () => {
	const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
	const thrown = await call('/more', token).res.catch((e) => e);
	expect(thrown).toMatchObject({ status: 403, body: { message: "You don't have access to this" } });
	expect(thrown.body.detail).toBeUndefined();
});

// Proves the hook deletes the cookie on the event and throws a real redirect, which
// SvelteKit's respond.js turns into a response carrying the cookie changes.
it('invalid token on / clears the cookie and redirects to /login', async () => {
	const { res, jar } = call('/', 'garbage');
	const thrown = await res.catch((e) => e);
	expect(thrown).toMatchObject({ status: 303, location: '/login' });
	expect(jar.has('session')).toBe(false);
});

it('invalid token cookie is cleared even when the request is allowed', async () => {
	const { res, jar } = call('/login', 'garbage');
	await res;
	expect(jar.has('session')).toBe(false);
});

it('renewing a near-expiry session re-sets the cookie with the new expiry', async () => {
	const DAY = 24 * 60 * 60_000;
	const { token, session } = createSession(db, ownerId, {
		userAgent: '',
		now: Date.now() - 20 * DAY
	});
	await db
		.update(sessions)
		.set({ lastSeenAt: Date.now() })
		.where(eq(sessions.id, session.id))
		.run();
	const before = Date.now();
	const { res, jar, opts } = call('/', token);
	await res;
	expect(jar.get('session')).toBe(token);
	const expires = opts.get('session').expires as Date;
	expect(expires.getTime()).toBeGreaterThan(before + 29 * DAY);
	expect(expires.getTime()).toBe(
		(await db.select().from(sessions).where(eq(sessions.id, session.id)).get())!.expiresAt
	);
});

it('a fresh session does not get its cookie re-sent', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const { res, opts } = call('/', token);
	await res;
	expect(opts.has('session')).toBe(false);
});

describe('keepalive', () => {
	const MIN = 60_000;
	const seen = async (id: string) =>
		(await db.select().from(sessions).where(eq(sessions.id, id)).get())!;

	it('returns 204 and refreshes lastSeenAt through the hook', async () => {
		const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		const old = Date.now() - 2 * MIN;
		await db.update(sessions).set({ lastSeenAt: old }).where(eq(sessions.id, session.id)).run();
		const { res, resolve } = call('/keepalive', token, 'POST');
		await res;
		expect(resolve).toHaveBeenCalled();
		expect((await seen(session.id)).lastSeenAt).toBeGreaterThan(old);
		expect((await keepalive({ locals: {} } as never)).status).toBe(204);
	});

	it('touchSession writes lastSeenAt for an unlocked session and never for a locked one', async () => {
		const a = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		const b = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		lockSession(db, b.session.id, Date.now());
		touchSession(db, a.session.id, 5_000_000_000_000);
		touchSession(db, b.session.id, 5_000_000_000_000);
		expect((await seen(a.session.id)).lastSeenAt).toBe(5_000_000_000_000);
		expect((await seen(b.session.id)).lastSeenAt).toBe(b.session.lastSeenAt);
	});

	it('pings every 15s keep a 1-minute auto-lock session unlocked for minutes', async () => {
		await db.update(settings).set({ autoLockMinutes: 1 }).run();
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const start = Date.now();
			const { token } = createSession(db, ownerId, { userAgent: '', now: start });
			for (let t = 15_000; t <= 5 * MIN; t += 15_000) {
				vi.setSystemTime(start + t);
				const { res, event } = call('/keepalive', token, 'POST');
				await res;
				expect((await keepalive(event as never)).status).toBe(204);
			}
			vi.setSystemTime(start + 5 * MIN + 10_000);
			const { res, resolve } = call('/', token);
			await res;
			expect(resolve).toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it('a helper may use it', async () => {
		const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
		const { res, resolve } = call('/keepalive', token, 'POST');
		await res;
		expect(resolve).toHaveBeenCalled();
	});

	it('a locked session is redirected to /unlock and stays locked and unrefreshed', async () => {
		const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		const old = Date.now() - 2 * MIN;
		lockSession(db, session.id, Date.now());
		await db.update(sessions).set({ lastSeenAt: old }).where(eq(sessions.id, session.id)).run();
		const thrown = await call('/keepalive', token, 'POST').res.catch((e) => e);
		expect(thrown).toMatchObject({ status: 303, location: '/unlock' });
		const row = await seen(session.id);
		expect(row.lockedAt).not.toBeNull();
		expect(row.lastSeenAt).toBe(old);
	});
});

it('a locked session whose user has no PIN is signed out and sent to /login', async () => {
	const noPin = await createUser(db, {
		username: 'kim',
		displayName: 'Kim',
		password: 'helperpass2',
		areas: ['selling']
	});
	const { token, session } = createSession(db, noPin.id, { userAgent: '', now: Date.now() });
	lockSession(db, session.id, Date.now());
	const { res, jar } = call('/unlock', token);
	expect(await res.catch((e) => e)).toMatchObject({ status: 303, location: '/login' });
	expect(jar.has('session')).toBe(false);
	expect(await db.select().from(sessions).where(eq(sessions.id, session.id)).get()).toBeUndefined();
});

describe('baking area', () => {
	const MIN = 60_000;
	const row = async (id: string) =>
		(await db.select().from(sessions).where(eq(sessions.id, id)).get())!;

	// App activity 10 minutes ago: past the main 5-minute lock, inside the 60-minute baking lock.
	async function idleOwner() {
		const now = Date.now();
		const s = createSession(db, ownerId, { userAgent: '', now });
		await db
			.update(sessions)
			.set({ lastSeenAt: now - 10 * MIN })
			.where(eq(sessions.id, s.session.id))
			.run();
		return s;
	}

	it('a /make/<id> request validates with area baking', async () => {
		const { token, session } = await idleOwner();
		const before = (await row(session.id)).lastSeenAt;
		const { res, resolve } = call('/make/abc', token);
		await res;
		expect(resolve).toHaveBeenCalled();
		expect((await row(session.id)).lockedAt).toBeNull();
		expect((await row(session.id)).bakingSeenAt).not.toBeNull();
		expect((await row(session.id)).lastSeenAt).toBe(before);
	});

	it('a /recipes request validates with area app', async () => {
		const { token, session } = await idleOwner();
		const thrown = await call('/recipes', token).res.catch((e) => e);
		expect(thrown).toMatchObject({ status: 303, location: '/unlock' });
		expect((await row(session.id)).lockedAt).not.toBeNull();
	});

	it('the baking data request is in the baking area too', async () => {
		const { token } = await idleOwner();
		const { res, resolve } = call('/make/abc/__data.json', token);
		await res;
		expect(resolve).toHaveBeenCalled();
	});

	it('uses the baking lock setting', async () => {
		await db.update(settings).set({ bakingLockMinutes: 5 }).run();
		const { token } = await idleOwner();
		const thrown = await call('/make/abc', token).res.catch((e) => e);
		expect(thrown).toMatchObject({ status: 303, location: '/unlock?returnTo=%2Fmake%2Fabc' });
	});

	it('/make/keepalive refreshes bakingSeenAt only', async () => {
		const { token, session } = await idleOwner();
		const before = (await row(session.id)).lastSeenAt;
		await db
			.update(sessions)
			.set({ bakingSeenAt: Date.now() - 30_000 })
			.where(eq(sessions.id, session.id))
			.run();
		const { res, event } = call('/make/keepalive', token, 'POST');
		await res;
		const t = Date.now();
		expect((await makeKeepalive(event as never)).status).toBe(204);
		expect((await row(session.id)).bakingSeenAt).toBeGreaterThanOrEqual(t);
		expect((await row(session.id)).lastSeenAt).toBe(before);
	});

	it('a locked session is sent to /unlock from the baking view and its keepalive', async () => {
		const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		lockSession(db, session.id, Date.now());
		for (const [path, method, location] of [
			['/make/abc', 'GET', '/unlock?returnTo=%2Fmake%2Fabc'],
			['/make/keepalive', 'POST', '/unlock']
		])
			expect(await call(path, token, method).res.catch((e) => e)).toMatchObject({
				status: 303,
				location
			});
		expect((await row(session.id)).bakingSeenAt).toBeNull();
	});

	it('a helper gets 403 from the baking view and its keepalive', async () => {
		const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
		for (const [path, method] of [
			['/make/abc', 'GET'],
			['/make/keepalive', 'POST'],
			['/make/abc/photo', 'GET'],
			['/make', 'GET']
		])
			expect(await call(path, token, method).res.catch((e) => e)).toMatchObject({ status: 403 });
	});
});

describe('Selling mode', () => {
	const selling = async (id: string) =>
		await db.update(sessions).set({ sellingAt: Date.now() }).where(eq(sessions.id, id)).run();

	it('a selling owner is sent to /sell/exit from any other page, and may use /sell', async () => {
		const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		await selling(session.id);
		expect(await call('/', token).res.catch((e) => e)).toMatchObject({
			status: 303,
			location: '/sell/exit?to=%2F'
		});
		expect(await call('/settings', token, 'POST').res.catch((e) => e)).toMatchObject({
			status: 303,
			location: '/sell/exit?to=%2Fsettings'
		});
		const { res, resolve, event } = call('/sell', token);
		await res;
		expect(resolve).toHaveBeenCalled();
		expect((event.locals as { session: { selling: boolean } }).session.selling).toBe(true);
	});

	it('a locked selling owner is sent to /unlock first', async () => {
		const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		await selling(session.id);
		lockSession(db, session.id, Date.now());
		expect(await call('/', token).res.catch((e) => e)).toMatchObject({
			status: 303,
			location: '/unlock'
		});
	});

	it('an owner not in Selling mode is not redirected', async () => {
		const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
		const { res, resolve, event } = call('/', token);
		await res;
		expect(resolve).toHaveBeenCalled();
		expect((event.locals as { session: { selling: boolean } }).session.selling).toBe(false);
	});
});

it("a locked session's sync post reaches the endpoint", async () => {
	const MIN = 60_000;
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const old = Date.now() - 2 * MIN;
	lockSession(db, session.id, Date.now());
	await db.update(sessions).set({ lastSeenAt: old }).where(eq(sessions.id, session.id)).run();
	const { res, resolve, event } = call('/sell/sync', token, 'POST');
	await res;
	expect(resolve).toHaveBeenCalled();
	expect((event.locals as { user?: { id: string } }).user?.id).toBe(ownerId);
	const row = (await db.select().from(sessions).where(eq(sessions.id, session.id)).get())!;
	expect(row.lockedAt).not.toBeNull();
	expect(row.lastSeenAt).toBe(old);
});

it("a locked session of a user without Selling can't sync", async () => {
	const cook = await createUser(db, {
		username: 'cook',
		displayName: 'Cook',
		password: 'cookpass123',
		areas: ['kitchen']
	});
	await setPin(db, cook.id, '2468');
	const { token, session } = createSession(db, cook.id, { userAgent: '', now: Date.now() });
	lockSession(db, session.id, Date.now());
	const { res, resolve } = call('/sell/sync', token, 'POST');
	expect(await res.catch((e) => e)).toMatchObject({ status: 303, location: '/unlock' });
	expect(resolve).not.toHaveBeenCalled();
});

it('an idle session syncing is neither locked nor kept awake', async () => {
	const MIN = 60_000;
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const old = Date.now() - 10 * MIN;
	await db.update(sessions).set({ lastSeenAt: old }).where(eq(sessions.id, session.id)).run();
	const { res, resolve } = call('/sell/sync', token, 'POST');
	await res;
	expect(resolve).toHaveBeenCalled();
	const row = (await db.select().from(sessions).where(eq(sessions.id, session.id)).get())!;
	expect(row.lockedAt).toBeNull();
	expect(row.lastSeenAt).toBe(old);
	// The next real request finds it idle and locks it.
	const thrown = await call('/', token).res.catch((e) => e);
	expect(thrown).toMatchObject({ status: 303, location: '/unlock' });
});

it('returns 503 while a restore runs, but lets /health through', async () => {
	setRestoring(true);
	try {
		const res = await call('/').res;
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('Restoring a backup, try again in a moment');
		const health = call('/health');
		expect((await health.res).status).toBe(200);
		expect(health.resolve).toHaveBeenCalled();
	} finally {
		setRestoring(false);
	}
});
