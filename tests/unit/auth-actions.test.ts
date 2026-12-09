import { isRedirect } from '@sveltejs/kit';
import { loginGuard } from '../../src/lib/server/auth/rate-limit';
import { createSession, validateSessionToken } from '../../src/lib/server/auth/session';
import { sessions } from '../../src/lib/core/db/schema';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as loginActions } from '../../src/routes/login/+page.server';
import { actions as logoutActions } from '../../src/routes/logout/+page.server';
import { actions as unlockActions } from '../../src/routes/unlock/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Action = (e: unknown) => Promise<unknown>;

function jarOf() {
	const jar = new Map<string, string>();
	return {
		jar,
		cookies: {
			set: (k: string, v: string) => void jar.set(k, v),
			get: (k: string) => jar.get(k),
			delete: (k: string) => void jar.delete(k)
		}
	};
}

async function outcome(p: Promise<unknown>) {
	try {
		return { result: (await p) as any };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e as { status: number; location: string } };
		throw e;
	}
}

function login(username: string, password: string) {
	const { jar, cookies } = jarOf();
	const fd = new FormData();
	fd.set('username', username);
	fd.set('password', password);
	return {
		jar,
		out: outcome(
			(loginActions.default as unknown as Action)({
				request: new Request('http://localhost/login', { method: 'POST', body: fd }),
				cookies,
				url: new URL('http://localhost/login'),
				getClientAddress: () => '1.2.3.4'
			})
		)
	};
}

async function seedSession(username: string) {
	const user = (await (await import('../../src/lib/core/users'))
		.listUsers(db))
		.find((u) => u.username === username)!;
	const { token, session } = createSession(db, user.id, { userAgent: '', now: Date.now() });
	const found = (await validateSessionToken(db, token, {
		now: Date.now(),
		autoLockMinutes: 5,
		bakingLockMinutes: 60,
		area: 'app' as const
	}))!;
	return { token, locals: { user: found.user, session: found.session } };
}

function unlock(locals: unknown, pin: string) {
	const { jar, cookies } = jarOf();
	const fd = new FormData();
	fd.set('pin', pin);
	return {
		jar,
		out: outcome(
			(unlockActions.default as unknown as Action)({
				request: new Request('http://localhost/unlock', { method: 'POST', body: fd }),
				cookies,
				locals
			})
		)
	};
}

const sessionCount = async () => (await db.select().from(sessions).all()).length;

beforeEach(async () => {
	db = openDb(':memory:');
	loginGuard.reset('quinn', '1.2.3.4');
	loginGuard.reset('sam', '1.2.3.4');
	const owner = await createOwner(db, {
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	expect(owner.areas).toEqual(['selling', 'orders', 'kitchen', 'inventory', 'money', 'admin']);
	const helper = await createUser(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'helperpass1',
		areas: ['selling']
	});
	await setPin(db, helper.id, '5678');
});

it('owner login redirects to / and sets the cookie', async () => {
	const { jar, out } = login('Quinn', 'password123');
	expect((await out).redirect).toMatchObject({ status: 303, location: '/' });
	expect(jar.has('session')).toBe(true);
});

it('helper login redirects to /sell', async () => {
	expect((await login('sam', 'helperpass1').out).redirect).toMatchObject({ location: '/sell' });
});

it('wrong password returns 400, and 5 failures then the right password returns 429', async () => {
	const first = (await login('quinn', 'nope-nope').out).result;
	expect(first.status).toBe(400);
	expect(first.data.message).toBe('Wrong username or password');
	for (let i = 0; i < 4; i++) await login('quinn', 'nope-nope').out;
	const blocked = (await login('quinn', 'password123').out).result;
	expect(blocked.status).toBe(429);
	expect(blocked.data.message).toBe('Too many attempts. Try again in 15 minutes.');
});

it('wrong PIN returns 400 with remaining 4', async () => {
	const { locals } = await seedSession('quinn');
	const res = (await unlock(locals, '0000').out).result;
	expect(res.status).toBe(400);
	expect(res.data).toMatchObject({ message: 'Wrong PIN', remaining: 4 });
});

it('correct PIN unlocks and redirects a Selling-only user to /sell', async () => {
	const { locals } = await seedSession('sam');
	expect((await unlock(locals, '5678').out).redirect).toMatchObject({ location: '/sell' });
});

it('five wrong PINs sign out, then the password still works', async () => {
	const { locals } = await seedSession('quinn');
	let last: Awaited<ReturnType<typeof outcome>> | undefined;
	let jar!: Map<string, string>;
	for (let i = 0; i < 5; i++) {
		const u = unlock(locals, '0000');
		jar = u.jar;
		last = await u.out;
	}
	expect(last!.redirect).toMatchObject({ status: 303, location: '/login?reason=pin' });
	expect(await sessionCount()).toBe(0);
	expect(jar.has('session')).toBe(false);
	expect((await login('quinn', 'password123').out).redirect).toMatchObject({ location: '/' });
});

it('logout deletes the session and redirects to /login', async () => {
	const { token, locals } = await seedSession('quinn');
	const { jar, cookies } = jarOf();
	jar.set('session', token);
	const out = await outcome((logoutActions.default as unknown as Action)({ locals, cookies }));
	expect(out.redirect).toMatchObject({ location: '/login' });
	expect(await sessionCount()).toBe(0);
	expect(jar.has('session')).toBe(false);
});

it('10 concurrent wrong logins: at most 5 are verified, the rest get 429, then the right password is blocked', async () => {
	const results = await Promise.all(
		Array.from({ length: 10 }, () => login('quinn', 'nope-nope').out)
	);
	const statuses = results.map((r) => r.result.status);
	expect(statuses.filter((s) => s === 400)).toHaveLength(5);
	expect(statuses.filter((s) => s === 429)).toHaveLength(5);
	const blocked = (await login('quinn', 'password123').out).result;
	expect(blocked.status).toBe(429);
});

it('a successful login resets the failure count', async () => {
	for (let i = 0; i < 4; i++) await login('quinn', 'nope-nope').out;
	expect((await login('quinn', 'password123').out).redirect).toMatchObject({ location: '/' });
	for (let i = 0; i < 4; i++)
		expect((await login('quinn', 'nope-nope').out).result.status).toBe(400);
});
