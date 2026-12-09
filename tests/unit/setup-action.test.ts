import { isRedirect } from '@sveltejs/kit';
import type { CoreDb } from '../../src/lib/core/db/types';
import { hasOwner } from '../../src/lib/core/settings';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions } from '../../src/routes/setup/+page.server';
import { openTestDb } from './helpers/db';

const fill = (over: Record<string, string> = {}) => {
	const fd = new FormData();
	const base = {
		businessName: 'Sam Bakes',
		displayName: 'Sam',
		username: 'sam',
		password: 'password123',
		pin: '1234',
		currency: 'USD',
		timezone: 'America/Chicago',
		...over
	};
	for (const [k, v] of Object.entries(base)) fd.set(k, v);
	return fd;
};

function run(fd: FormData) {
	const jar = new Map<string, string>();
	const cookies = {
		set: (k: string, v: string) => void jar.set(k, v),
		get: (k: string) => jar.get(k),
		delete: (k: string) => void jar.delete(k)
	};
	const call = (actions.default as unknown as (e: unknown) => Promise<unknown>)({
		request: new Request('http://localhost/setup', { method: 'POST', body: fd }),
		cookies,
		url: new URL('http://localhost/setup')
	});
	return { jar, call };
}

beforeEach(async () => {
	db = await openTestDb();
});

it('valid form redirects to / and sets the session cookie', async () => {
	const { jar, call } = run(fill());
	let thrown: unknown;
	await call.catch((e) => (thrown = e));
	expect(isRedirect(thrown)).toBe(true);
	expect(thrown).toMatchObject({ status: 303, location: '/' });
	expect(jar.has('session')).toBe(true);
	expect(await hasOwner(db)).toBe(true);
});

it('second submit fails with fields.setup', async () => {
	await run(fill()).call.catch(() => {});
	const res = (await run(fill({ username: 'other' })).call) as { status: number; data: any };
	expect(res.status).toBe(400);
	expect(res.data.fields.setup).toBeDefined();
});

it('short PIN fails with fields.pin and never echoes secrets', async () => {
	const res = (await run(fill({ pin: '12' })).call) as { status: number; data: any };
	expect(res.status).toBe(400);
	expect(res.data.fields.pin).toBeDefined();
	expect(res.data.values).not.toHaveProperty('password');
	expect(res.data.values).not.toHaveProperty('pin');
});
