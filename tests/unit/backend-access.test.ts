// /api/load and /api/action are checked as the page they act for: the same access rules, idle
// clocks and redirects as opening that page, answered as JSON the client turns into navigation.
import { eq } from 'drizzle-orm';
import { parse } from 'devalue';
import { sessions, settings } from '../../src/lib/core/db/schema';
import { createSession, lockSession } from '../../src/lib/server/auth/session';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { handle } from '../../src/hooks.server';
import { GET as apiLoad } from '../../src/routes/api/load/+server';
import { POST as apiAction } from '../../src/routes/api/action/+server';
import { openDb, type AppDb } from '../../src/lib/server/db';

const MIN = 60_000;
const PAY = '/(app)/settings/payment-types';

const loadUrl = (key: string, url: string, data = 1) =>
	`/api/load?${new URLSearchParams({ key, url, params: '{}', data: String(data) })}`;
const actionUrl = (url: string) => `/api/action?${new URLSearchParams({ url })}`;

/** Runs a request through the hook, with the real endpoints behind it. */
function call(path: string, token?: string, body?: FormData) {
	const jar = new Map<string, string>();
	if (token) jar.set('session', token);
	const url = new URL(`http://localhost${path}`);
	const event = {
		url,
		request: new Request(url, body ? { method: 'POST', body } : {}),
		isDataRequest: false,
		cookies: {
			get: (k: string) => jar.get(k),
			set: (k: string, v: string) => void jar.set(k, v),
			delete: (k: string) => void jar.delete(k)
		},
		locals: {}
	};
	const resolve = vi.fn(async (ev: unknown) =>
		url.pathname === '/api/load'
			? (apiLoad as (e: unknown) => Promise<Response>)(ev)
			: (apiAction as (e: unknown) => Promise<Response>)(ev)
	);
	const res = (handle as any)({ event, resolve }) as Promise<Response>;
	return { res, jar, resolve, event };
}

const answer = async (r: Promise<Response>) => {
	const res = await r;
	expect(res.status).toBe(200);
	return (await res.json()) as Record<string, any>;
};

let ownerId: string;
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
});

const row = async (id: string) =>
	(await db.select().from(sessions).where(eq(sessions.id, id)).get())!;

it('an allowed /api/load answers the page data', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const r = await answer(call(loadUrl(`page:${PAY}`, '/settings/payment-types?add=1'), token).res);
	expect(r.type).toBe('data');
	const data = parse(r.data);
	expect(data.adding).toBe(true);
	expect(data.items.map((i: { id: string }) => i.id)).toEqual(
		(await listPaymentTypes(db)).map((p) => p.id)
	);
});

it('expired session on /api/load answers a redirect to /login', async () => {
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	await db
		.update(sessions)
		.set({ expiresAt: Date.now() - 1 })
		.where(eq(sessions.id, session.id))
		.run();
	// What opening the page itself does today.
	const page = await call('/settings/payment-types', token).res.catch((e) => e);
	expect(page).toMatchObject({ status: 303, location: '/login' });

	const { res, jar } = call(loadUrl(`page:${PAY}`, '/settings/payment-types'), token);
	expect(await answer(res)).toEqual({ type: 'redirect', status: 303, location: page.location });
	// The dead cookie is cleared on the API answer too.
	expect(jar.has('session')).toBe(false);
});

it('helper without money area is refused /reports via /api/load', async () => {
	const cook = await createUser(db, {
		username: 'cook',
		displayName: 'Cook',
		password: 'cookpass123',
		areas: ['kitchen']
	});
	await setPin(db, cook.id, '2468');
	const { token } = createSession(db, cook.id, { userAgent: '', now: Date.now() });
	// Today's page answer, as a thrown kit error.
	const page = await call('/reports', token).res.catch((e) => e);
	expect(page.status).toBe(403);

	const r = await answer(call(loadUrl('page:/(app)/reports', '/reports'), token).res);
	expect(r).toEqual({ type: 'error', status: 403, error: page.body });
	expect(r.error).toMatchObject({
		status: 403,
		message: "You don't have access to this",
		detail: 'Reports is part of Money. An Admin can give you access in Settings › Users.',
		back: { href: '/', label: 'Home' }
	});
});

it('an encoded target path is checked decoded', async () => {
	const cook = await createUser(db, {
		username: 'cook',
		displayName: 'Cook',
		password: 'cookpass123',
		areas: ['kitchen']
	});
	await setPin(db, cook.id, '2468');
	const { token } = createSession(db, cook.id, { userAgent: '', now: Date.now() });
	const r = await answer(call(loadUrl('page:/(app)/reports', '/%72eports'), token).res);
	expect(r).toMatchObject({ type: 'error', status: 403 });
});

it('a load key must belong to the target page', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	expect(await answer(call(loadUrl(`page:${PAY}`, '/'), token).res)).toMatchObject({
		type: 'error',
		status: 404
	});
	expect(await answer(call(loadUrl('page:/nowhere', '/nowhere'), token).res)).toMatchObject({
		type: 'error'
	});
});

it('a target that is not a same-origin path is a bad request', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	for (const url of ['//evil.example/x', 'https://evil.example/', 'settings', '']) {
		const thrown = await call(loadUrl(`page:${PAY}`, url), token).res.catch((e) => e);
		expect(thrown).toMatchObject({ status: 400 });
	}
});

it('a locked session on /api/load of a Make page is sent to /unlock with a return target', async () => {
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	lockSession(db, session.id, Date.now());
	const r = await answer(call(loadUrl('page:/make/[recipeId]', '/make/abc'), token).res);
	expect(r).toEqual({
		type: 'redirect',
		status: 303,
		location: '/unlock?returnTo=%2Fmake%2Fabc'
	});
});

it('a selling session is sent to /sell/exit for the target page', async () => {
	const { token, session } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	await db.update(sessions).set({ sellingAt: Date.now() }).where(eq(sessions.id, session.id)).run();
	const fd = new FormData();
	fd.set('label', 'Zelle');
	const r = await answer(call(actionUrl('/settings/payment-types?/addPayment'), token, fd).res);
	expect(r).toEqual({
		type: 'redirect',
		status: 303,
		location: '/sell/exit?to=%2Fsettings%2Fpayment-types'
	});
	expect((await listPaymentTypes(db)).map((p) => p.label)).not.toContain('Zelle');
});

describe('idle clocks', () => {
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

	it('/api/action for /make/… uses the baking idle clock', async () => {
		const { token, session } = await idleOwner();
		const before = (await row(session.id)).lastSeenAt;
		const r = await answer(call(actionUrl('/make/abc?/start'), token, new FormData()).res);
		// No Make page is served from the backend here, so the action itself is not found,
		// but the session was checked against the baking clock and stays open.
		expect(r).toMatchObject({ type: 'error', status: 404 });
		expect((await row(session.id)).lockedAt).toBeNull();
		expect((await row(session.id)).bakingSeenAt).not.toBeNull();
		expect((await row(session.id)).lastSeenAt).toBe(before);
	});

	it('/api/action for an app page uses the main clock and locks', async () => {
		const { token, session } = await idleOwner();
		const fd = new FormData();
		fd.set('label', 'Zelle');
		const r = await answer(call(actionUrl('/settings/payment-types?/addPayment'), token, fd).res);
		// A post never gets a return target.
		expect(r).toEqual({ type: 'redirect', status: 303, location: '/unlock' });
		expect((await row(session.id)).lockedAt).not.toBeNull();
		expect((await listPaymentTypes(db)).map((p) => p.label)).not.toContain('Zelle');
	});

	it('/api/load uses the baking lock setting for a Make page', async () => {
		await db.update(settings).set({ bakingLockMinutes: 5 }).run();
		const { token } = await idleOwner();
		const r = await answer(call(loadUrl('page:/make/[recipeId]', '/make/abc'), token).res);
		expect(r).toEqual({
			type: 'redirect',
			status: 303,
			location: '/unlock?returnTo=%2Fmake%2Fabc'
		});
	});
});

it('an allowed /api/action runs the action and answers in the action-result format', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const fd = new FormData();
	fd.set('label', 'Zelle');
	const r = await answer(
		call(actionUrl('/settings/payment-types?item=x&/addPayment'), token, fd).res
	);
	expect(r).toMatchObject({
		type: 'success',
		status: 200,
		location: '/settings/payment-types?item=x'
	});
	expect(parse(r.data)).toEqual({ action: 'addPayment', ok: true });
	expect((await listPaymentTypes(db)).map((p) => p.label)).toContain('Zelle');

	const bad = new FormData();
	bad.set('label', '');
	const f = await answer(call(actionUrl('/settings/payment-types?/addPayment'), token, bad).res);
	expect(f).toMatchObject({ type: 'failure', status: 400 });
	expect(parse(f.data)).toMatchObject({ action: 'addPayment', id: null, values: { label: '' } });
});

it('an unknown action or route on /api/action is a 404', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	for (const url of [
		'/settings/payment-types?/nope',
		'/settings/payment-types',
		'/settings/payment-types?/default',
		'/settings/nowhere?/save'
	]) {
		const r = await answer(call(actionUrl(url), token, new FormData()).res);
		expect(r).toMatchObject({ type: 'error', status: 404 });
	}
});

it('any other /api path is refused, as a path in no area', async () => {
	const { token } = createSession(db, ownerId, { userAgent: '', now: Date.now() });
	const thrown = await call('/api/other', token).res.catch((e) => e);
	expect(thrown).toMatchObject({ status: 403 });
});
