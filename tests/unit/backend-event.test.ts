import { eq } from 'drizzle-orm';
import { sessions } from '../../src/lib/core/db/schema';
import { createSession } from '../../src/lib/server/auth/session';
import { createOwner } from '../../src/lib/server/users';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { takeFlashCookie } from '../../src/lib/server/auth/cookies';
import { backendEvent } from '../../src/lib/backend/server/event';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { memoryFlash, testEvent } from './helpers/event';

type Jar = Map<string, { value: string; opts: unknown }>;

function requestEvent(locals: object, jar: Jar = new Map()) {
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
		opts: { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 300 }
	});
	expect(e.flash.take('package-flash')).toBe('{"message":"Packed"}');
	expect(deleted).toEqual([{ name: 'package-flash', opts: { path: '/' } }]);
	expect(e.flash.take('package-flash')).toBeUndefined();
});

describe('a flash is only taken under the path it was set for', () => {
	const at = (jar: Jar, path: string) => {
		const { event, deleted } = requestEvent({ user: null, session: null }, jar);
		return { e: backendEvent(event, '', {}, new URL(`http://localhost${path}`), true), deleted };
	};

	it('a page elsewhere leaves it for its own page', () => {
		const jar: Jar = new Map();
		at(jar, '/make/r1/session?/stop').e.flash.set('make-warnings', 'Short on flour', '/orders');
		const make = at(jar, '/make/r1');
		expect(make.e.flash.take('make-warnings')).toBeUndefined();
		expect(make.deleted).toEqual([]);
		expect(jar.has('make-warnings')).toBe(true);
		// The order page it was left for takes it.
		const order = at(jar, '/orders/o1');
		expect(order.e.flash.take('make-warnings')).toBe('Short on flour');
		expect(jar.has('make-warnings')).toBe(false);
	});

	it('a page under the path takes it, and a sibling path with the same start does not', () => {
		const jar: Jar = new Map();
		at(jar, '/make/r1/session?/stop').e.flash.set('make-warnings', 'w', '/make');
		expect(at(jar, '/makeup').e.flash.take('make-warnings')).toBeUndefined();
		expect(at(jar, '/make/r1').e.flash.take('make-warnings')).toBe('w');
	});

	it('an unreadable cookie is dropped', () => {
		const jar: Jar = new Map([['make-warnings', { value: 'not json', opts: {} }]]);
		const page = at(jar, '/make');
		expect(page.e.flash.take('make-warnings')).toBeUndefined();
		expect(jar.has('make-warnings')).toBe(false);
	});

	it('a server page reads a backend flash the same way (path in the value, deleted at /)', () => {
		const jar: Jar = new Map();
		at(jar, '/make/r1/session?/save').e.flash.set('make-warnings', '["w"]', '/orders');
		const { event, deleted } = requestEvent({ user: null, session: null }, jar);
		// A Make page leaves it; the order page takes it once and clears the site-wide cookie.
		expect(takeFlashCookie(event.cookies, 'make-warnings', '/make/r1')).toBeUndefined();
		expect(jar.has('make-warnings')).toBe(true);
		expect(takeFlashCookie(event.cookies, 'make-warnings', '/orders/o1')).toBe('["w"]');
		expect(deleted).toEqual([{ name: 'make-warnings', opts: { path: '/' } }]);
		expect(jar.has('make-warnings')).toBe(false);
	});

	it('the test flash behaves the same', () => {
		const flash = memoryFlash();
		const make = testEvent({ db, url: '/make/r1/session?/stop', flash });
		make.flash.set('make-warnings', 'w', '/orders');
		expect(testEvent({ db, url: '/make/r1', flash }).flash.take('make-warnings')).toBeUndefined();
		expect(testEvent({ db, url: '/orders/o1', flash }).flash.take('make-warnings')).toBe('w');
		expect(flash.all.size).toBe(0);
	});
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

describe('device preferences', () => {
	it('only the listed names are readable; the session cookie is not', () => {
		const jar: Jar = new Map([
			['recipeView', { value: 'grouped', opts: {} }],
			['session', { value: 'secret-token', opts: {} }]
		]);
		const { event } = requestEvent({ user: null, session: null }, jar);
		const e = backendEvent(event, '', {}, new URL('http://localhost/recipes/new'), true);
		expect(e.host.devicePref('recipeView')).toBe('grouped');
		expect(e.host.devicePref('session')).toBeUndefined();
		expect(e.host.devicePref('make-warnings')).toBeUndefined();
	});
});
