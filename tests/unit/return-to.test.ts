import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createSession, lockSession } from '../../src/lib/server/auth/session';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';
import { getUser } from '../../src/lib/core/users';
import { makeReturnOf, safeMakeReturn, unlockUrl } from '../../src/lib/return-to';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as unlockActions } from '../../src/routes/unlock/+page.server';
import { actions as lockActions } from '../../src/routes/lock/+page.server';

describe('safeMakeReturn', () => {
	it.each([
		['/make', '/make'],
		['/make/abc123', '/make/abc123'],
		['/make/ab_c-D9', '/make/ab_c-D9'],
		['/make/abc?made=x,y', '/make/abc'],
		['/make/abc/session?from=scratch&batches=2', '/make/abc/session?from=scratch&batches=2'],
		[
			'/make/abc/session?from=scratch&batches=1 1/2',
			'/make/abc/session?from=scratch&batches=1+1%2F2'
		],
		[
			'/make/abc/session?from=scratch&batches=1+1%2F2',
			'/make/abc/session?from=scratch&batches=1+1%2F2'
		],
		['/make/abc/session?from=scratch&batches=1½', '/make/abc/session?from=scratch&batches=1%C2%BD'],
		[
			'/make/abc/session?from=s1&lot=l-1:0.5&lot=l-2:1',
			'/make/abc/session?from=s1&lot=l-1%3A0.5&lot=l-2%3A1'
		],
		['/make/abc/session', '/make/abc/session']
	])('accepts %s', (v, out) => expect(safeMakeReturn(v)).toBe(out));

	it('is the same target when checked again', () => {
		const once = safeMakeReturn('/make/abc/session?from=scratch&batches=1 1/2')!;
		expect(safeMakeReturn(once)).toBe(once);
	});

	it.each([
		'//evil.com',
		'https://evil.com',
		'/recipes',
		'/make/../settings',
		'/\evil',
		'/make/.//evil.com',
		'/make/..//evil.com',
		'/make/%2e//evil.com',
		'/make/abc/..//evil.com',
		'/make/%2F%2Fevil.com',
		'/make/',
		'/make/keepalive',
		'/make/abc/extra',
		'/make/abc/photo',
		'/make/abc/session?from=scratch&x=1',
		'/make/abc/session?next=//evil.com',
		'/make/abc#x',
		'/make/abc/session?from=%2F%2Fevil%3F',
		'/make/abc/session?from=a#x',
		'/make/abc\n',
		'/bake/abc',
		'make/abc',
		'',
		null,
		undefined,
		42
	])('rejects %j', (v) => expect(safeMakeReturn(v)).toBeNull());
});

it('makeReturnOf keeps a session start and rejects other pages', () => {
	expect(makeReturnOf('/make/abc', '')).toBe('/make/abc');
	expect(makeReturnOf('/make/abc/session', '?from=scratch&batches=1%201%2F2')).toBe(
		'/make/abc/session?from=scratch&batches=1+1%2F2'
	);
	expect(makeReturnOf('/recipes', '')).toBeNull();
	expect(makeReturnOf('/make/abc/session', '?batches=<b>')).toBeNull();
});

it('unlockUrl wraps the target', () => {
	expect(unlockUrl(null)).toBe('/unlock');
	expect(unlockUrl('/make/abc')).toBe('/unlock?returnTo=%2Fmake%2Fabc');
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
				areas: ['selling']
			})
		).id;
		await setPin(db, helperId, '5678');
	});

	async function unlock(userId: string, pin: string, search: string) {
		const { session } = createSession(db, userId, { userAgent: '', now: Date.now() });
		lockSession(db, session.id, Date.now());
		const user = (await getUser(db, userId))!;
		const fd = new FormData();
		fd.set('pin', pin);
		try {
			await actions_default(unlockActions)({
				request: new Request('http://localhost/unlock' + search, { method: 'POST', body: fd }),
				url: new URL('http://localhost/unlock' + search),
				locals: { session: { ...session, locked: true }, user },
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

	it('owner returns to the Make page after unlocking', async () => {
		expect(await unlock(ownerId, '1234', q('/make/abc/session?from=scratch&batches=1 1/2'))).toBe(
			'/make/abc/session?from=scratch&batches=1+1%2F2'
		);
		expect(await unlock(ownerId, '1234', q('/make/abc'))).toBe('/make/abc');
	});

	it.each(['//evil.com', 'https://evil.com', '/recipes', '/make/../settings', '/\\evil'])(
		'owner with returnTo %s goes Home',
		async (t) => {
			expect(await unlock(ownerId, '1234', q(t))).toBe('/');
		}
	);

	it('no returnTo goes Home; a Selling-only user never gets a Make target', async () => {
		expect(await unlock(ownerId, '1234', '')).toBe('/');
		expect(await unlock(helperId, '5678', q('/make/abc'))).toBe('/sell');
	});

	it('only a user with Kitchen gets a Make target', async () => {
		const money = await createUser(db, {
			username: 'mona',
			displayName: 'Mona',
			password: 'password123',
			areas: ['money']
		});
		await setPin(db, money.id, '2468');
		expect(await unlock(money.id, '2468', q('/make/abc'))).toBe('/');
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
		expect(await lock('/make/abc/session?from=scratch&batches=2')).toBe(
			'/unlock?returnTo=' + encodeURIComponent('/make/abc/session?from=scratch&batches=2')
		);
		expect(await lock('//evil.com')).toBe('/unlock');
	});
});
