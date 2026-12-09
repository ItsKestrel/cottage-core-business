import { isRedirect } from '@sveltejs/kit';
import { loginGuard } from '../../src/lib/server/auth/rate-limit';
import { createOwner } from '../../src/lib/server/users';
import { getUser, listUsers } from '../../src/lib/core/users';
import { verifySecret } from '../../src/lib/server/auth/password';
import { users } from '../../src/lib/core/db/schema';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions } from '../../src/routes/account/pin/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

async function run(fields: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	const user = await getUser(db, (await listUsers(db))[0].id);
	try {
		return (await (actions.default as unknown as (e: unknown) => Promise<unknown>)({
			request: new Request('http://localhost/account/pin', { method: 'POST', body: fd }),
			locals: { user },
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
});

const good = { pin: '4321', confirm: '4321', password: 'password123' };

it('changes the PIN with the right password', async () => {
	const res = await run(good);
	expect(res.redirect).toMatchObject({ status: 303, location: '/' });
	const row = (await db.select().from(users).get())!;
	expect(await verifySecret(row.pinHash!, '4321')).toBe(true);
});

it('wrong current password returns 400', async () => {
	const res = await run({ ...good, password: 'wrong-password' });
	expect(res.status).toBe(400);
	expect(res.data.message).toBe('Wrong password');
});

it('5 wrong passwords then the right one returns 429', async () => {
	for (let i = 0; i < 5; i++) await run({ ...good, password: 'wrong-password' });
	const res = await run(good);
	expect(res.status).toBe(429);
	expect(res.data.message).toBe('Too many attempts. Try again in 15 minutes.');
});

it('mismatched confirm returns 400', async () => {
	const res = await run({ ...good, confirm: '9999' });
	expect(res.status).toBe(400);
	expect(res.data.message).toBe('PINs do not match');
});

it('invalid PIN returns 400', async () => {
	const res = await run({ ...good, pin: '12', confirm: '12' });
	expect(res.status).toBe(400);
	expect(res.data.message).toBe('PIN must be 4 to 6 digits');
});

it('10 concurrent wrong passwords: at most 5 are verified, then the right one is blocked', async () => {
	const results = await Promise.all(
		Array.from({ length: 10 }, () => run({ ...good, password: 'wrong-password' }))
	);
	const statuses = results.map((r) => r.status);
	expect(statuses.filter((s) => s === 400)).toHaveLength(5);
	expect(statuses.filter((s) => s === 429)).toHaveLength(5);
	expect((await run(good)).status).toBe(429);
});
