import { eq } from 'drizzle-orm';
import { sessions } from '../../src/lib/core/db/schema';
import { createSession } from '../../src/lib/server/auth/session';
import { createOwner } from '../../src/lib/server/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { backendEvent } from '../../src/lib/backend/server/event';
import { openDb, type AppDb } from '../../src/lib/server/db';

function requestEvent(locals: object) {
	const jar = new Map<string, { value: string; opts: unknown }>();
	const deleted: { name: string; opts: unknown }[] = [];
	const event = {
		url: new URL('http://localhost/api/action?url=%2Fpackage%3F%2Fpack'),
		cookies: {
			get: (k: string) => jar.get(k)?.value,
			set: (k: string, value: string, opts: unknown) => void jar.set(k, { value, opts }),
			delete: (k: string, opts: unknown) => {
				jar.delete(k);
				deleted.push({ name: k, opts });
			}
		},
		locals
	};
	return { event: event as any, jar, deleted };
}

beforeEach(() => {
	db = openDb(':memory:');
});

it('a flash is a site-wide cookie, so /api/load receives it; take reads it once', () => {
	const { event, jar, deleted } = requestEvent({ user: null, session: null });
	const target = new URL('http://localhost/package?/pack');
	const e = backendEvent(event, '/(app)/package', {}, target, false);
	e.flash.set('package-flash', '{"message":"Packed"}', '/package');
	expect(jar.get('package-flash')).toMatchObject({
		value: '{"message":"Packed"}',
		opts: { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 300 }
	});
	expect(e.flash.take('package-flash')).toBe('{"message":"Packed"}');
	expect(deleted).toEqual([{ name: 'package-flash', opts: { path: '/' } }]);
	expect(e.flash.take('package-flash')).toBeUndefined();
});

it('carries the target URL, route, params and user', () => {
	const user = { id: 'u1', displayName: 'Quinn' };
	const { event } = requestEvent({ user, session: null });
	const target = new URL('http://localhost/orders/o1?tab=items');
	const e = backendEvent(event, '/(app)/orders/[id]', { id: 'o1' }, target, true);
	expect(e).toMatchObject({
		url: target,
		routeId: '/(app)/orders/[id]',
		params: { id: 'o1' },
		user,
		isDataRequest: true
	});
	expect(e.db).toBe(db);
});

it('selling.enter puts the session in Selling mode', async () => {
	const owner = await createOwner(db, {
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	const { session } = createSession(db, owner.id, { userAgent: '', now: Date.now() });
	const locals = { user: owner, session: { ...session } };
	const { event } = requestEvent(locals);
	const e = backendEvent(event, '/sell', {}, new URL('http://localhost/sell'), false);
	expect(e.selling.active).toBe(false);
	await e.selling.enter();
	expect(e.selling.active).toBe(true);
	expect(locals.session.selling).toBe(true);
	const row = await db.select().from(sessions).where(eq(sessions.id, session.id)).get();
	expect(row!.sellingAt).not.toBeNull();
});
