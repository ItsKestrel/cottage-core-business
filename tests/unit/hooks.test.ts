import { openDb, type AppDb } from '../../src/lib/server/db';
import { createSession, lockSession } from '../../src/lib/server/auth/session';
import { eq } from 'drizzle-orm';
import { sessions } from '../../src/lib/server/db/schema';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { handle } from '../../src/hooks.server';

function call(path: string, token?: string) {
	const jar = new Map<string, string>();
	const opts = new Map<string, any>();
	if (token) jar.set('session', token);
	const event = {
		url: new URL(`http://localhost${path}`),
		request: new Request(`http://localhost${path}`),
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
	return { res, jar, resolve, opts };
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
			role: 'helper'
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

it('helper requesting /settings gets 403 with no-store', async () => {
	const { token } = createSession(db, helperId, { userAgent: '', now: Date.now() });
	const res = await call('/settings', token).res;
	expect(res.status).toBe(403);
	expect(await res.text()).toBe('Not allowed for this account');
	expect(res.headers.get('cache-control')).toBe('no-store');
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
	db.update(sessions).set({ lastSeenAt: Date.now() }).where(eq(sessions.id, session.id)).run();
	const before = Date.now();
	const { res, jar, opts } = call('/', token);
	await res;
	expect(jar.get('session')).toBe(token);
	const expires = opts.get('session').expires as Date;
	expect(expires.getTime()).toBeGreaterThan(before + 29 * DAY);
	expect(expires.getTime()).toBe(
		db.select().from(sessions).where(eq(sessions.id, session.id)).get()!.expiresAt
	);
});

it('a fresh session does not get its cookie re-sent', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const { res, opts } = call('/', token);
	await res;
	expect(opts.has('session')).toBe(false);
});
