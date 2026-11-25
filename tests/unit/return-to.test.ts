import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createSession, lockSession } from '../../src/lib/server/auth/session';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';
import { bakeLocation, bakeReturnOf, safeBakeReturn, unlockUrl } from '../../src/lib/return-to';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as unlockActions } from '../../src/routes/unlock/+page.server';
import { actions as lockActions } from '../../src/routes/lock/+page.server';

describe('safeBakeReturn', () => {
	it.each([
		'/bake/abc123',
		'/bake/ab_c-D9',
		'/bake/abc?batches=2',
		'/bake/abc?batches=1.5',
		'/bake/abc?batches=1 1/2',
		'/bake/abc?batches=1½',
		'/bake/abc?batches='
	])('accepts %s', (v) => expect(safeBakeReturn(v)).toBe(v));

	it.each([
		'//evil.com',
		'https://evil.com',
		'/recipes',
		'/bake/../settings',
		'/\\evil',
		'/bake',
		'/bake/',
		'/bake/abc/extra',
		'/bake/abc?batches=2&x=1',
		'/bake/abc?next=//evil.com',
		'/bake/abc#x',
		'/bake/abc?batches=%2F%2Fevil',
		'/bake/abc\n',
		'bake/abc',
		'',
		null,
		undefined,
		42
	])('rejects %j', (v) => expect(safeBakeReturn(v)).toBeNull());
});

it('bakeReturnOf decodes batches and rejects other pages', () => {
	expect(bakeReturnOf('/bake/abc', '')).toBe('/bake/abc');
	expect(bakeReturnOf('/bake/abc', '?batches=1%201%2F2')).toBe('/bake/abc?batches=1 1/2');
	expect(bakeReturnOf('/recipes', '')).toBeNull();
	expect(bakeReturnOf('/bake/abc', '?batches=//evil')).toBeNull();
});

it('bakeLocation re-encodes batches, unlockUrl wraps the target', () => {
	expect(bakeLocation('/bake/abc?batches=1 1/2')).toBe('/bake/abc?batches=1%201%2F2');
	expect(bakeLocation('/bake/abc')).toBe('/bake/abc');
	expect(unlockUrl(null)).toBe('/unlock');
	expect(unlockUrl('/bake/abc')).toBe('/unlock?returnTo=%2Fbake%2Fabc');
});

describe('lock and unlock actions', () => {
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

	async function unlock(userId: string, pin: string, search: string) {
		const { session } = createSession(db, userId, { userAgent: '', now: Date.now() });
		lockSession(db, session.id, Date.now());
		const user = db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, userId) }).sync()!;
		const fd = new FormData();
		fd.set('pin', pin);
		try {
			await actions_default(unlockActions)({
				request: new Request('http://localhost/unlock' + search, { method: 'POST', body: fd }),
				url: new URL('http://localhost/unlock' + search),
				locals: { session: { ...session, locked: true }, user: { ...user, role: user.role } },
				cookies: { delete: () => {}, set: () => {} }
			});
		} catch (e) {
			if (isRedirect(e)) return e.location;
			throw e;
		}
		throw new Error('no redirect');
	}
	const actions_default = (a: any) => a.default as (e: unknown) => Promise<unknown>;
	const q = (t: string) => '?returnTo=' + encodeURIComponent(t);

	it('owner returns to the bake page after unlocking', async () => {
		expect(await unlock(ownerId, '1234', q('/bake/abc?batches=1 1/2'))).toBe(
			'/bake/abc?batches=1%201%2F2'
		);
		expect(await unlock(ownerId, '1234', q('/bake/abc'))).toBe('/bake/abc');
	});

	it.each(['//evil.com', 'https://evil.com', '/recipes', '/bake/../settings', '/\\evil'])(
		'owner with returnTo %s goes Home',
		async (t) => {
			expect(await unlock(ownerId, '1234', q(t))).toBe('/');
		}
	);

	it('no returnTo goes Home; a helper never gets a bake target', async () => {
		expect(await unlock(ownerId, '1234', '')).toBe('/');
		expect(await unlock(helperId, '5678', q('/bake/abc'))).toBe('/sell');
	});

	it('the lock action carries a valid target to /unlock and drops a bad one', async () => {
		async function lock(target: string) {
			const fd = new FormData();
			fd.set('returnTo', target);
			try {
				await actions_default(lockActions)({
					request: new Request('http://localhost/lock', { method: 'POST', body: fd }),
					locals: { session: null }
				});
			} catch (e) {
				if (isRedirect(e)) return e.location;
				throw e;
			}
		}
		expect(await lock('/bake/abc?batches=2')).toBe(
			'/unlock?returnTo=' + encodeURIComponent('/bake/abc?batches=2')
		);
		expect(await lock('//evil.com')).toBe('/unlock');
	});
});
