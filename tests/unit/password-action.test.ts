import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { loginGuard } from '../../src/lib/server/auth/rate-limit';
import { createSession, listSessions } from '../../src/lib/server/auth/session';
import { authenticate, createOwner } from '../../src/lib/server/users';
import { getUser, listUsers } from '../../src/lib/core/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions } from '../../src/routes/account/password/+page.server';

let keep: string;

async function run(fields: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	const user = await getUser(db, (await listUsers(db))[0].id);
	try {
		return (await (actions.default as unknown as (e: unknown) => Promise<unknown>)({
			request: new Request('http://localhost/account/password', { method: 'POST', body: fd }),
			locals: { user, session: { id: keep } },
			getClientAddress: () => '1.2.3.4'
		})) as any;
	} catch (e) {
		if (isRedirect(e)) return { redirect: e };
		throw e;
	}
}

beforeEach(async () => {
	db = openDb(':memory:');
	loginGuard.reset('sam', '1.2.3.4');
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	const userId = (await listUsers(db))[0].id;
	keep = createSession(db, userId, { userAgent: 'this phone', now: Date.now() }).session.id;
	createSession(db, userId, { userAgent: 'other phone', now: Date.now() });
});

const good = { current: 'password123', password: 'newpass456', confirm: 'newpass456' };

it('changes the password and signs out the other sessions only', async () => {
	expect(await run(good)).toEqual({ changed: true });
	expect(await authenticate(db, 'sam', 'newpass456')).toBeTruthy();
	expect(await authenticate(db, 'sam', 'password123')).toBeFalsy();
	expect(listSessions(db).map((s) => s.id)).toEqual([keep]);
});

it('says when the current password is wrong', async () => {
	const res = await run({ ...good, current: 'nope' });
	expect(res.status).toBe(400);
	expect(res.data.message).toBe('Current password is wrong');
	expect(await authenticate(db, 'sam', 'password123')).toBeTruthy();
});

it('new passwords must match', async () => {
	const res = await run({ ...good, confirm: 'newpass457' });
	expect(res.data.message).toBe('Passwords do not match');
});

it('a new password must be at least 8 characters', async () => {
	const res = await run({ ...good, password: 'short1', confirm: 'short1' });
	expect(res.data.message).toBe('Password must be at least 8 characters');
});

it('is rate-limited like sign-in', async () => {
	for (let i = 0; i < 5; i++) await run({ ...good, current: 'nope' });
	const res = await run(good);
	expect(res.status).toBe(429);
	expect(res.data.message).toBe('Too many attempts. Try again in 15 minutes.');
});
