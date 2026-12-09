import { isRedirect } from '@sveltejs/kit';
import { createSession, validateSessionToken } from '../../src/lib/server/auth/session';
import { createOwner } from '../../src/lib/server/users';
import { listUsers } from '../../src/lib/core/users';
import { getSettings } from '../../src/lib/core/settings';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

const recompute = vi.hoisted(() => ({ fail: false }));
vi.mock('../../src/lib/core/inventory/ledger', async (orig) => {
	const real = await orig<typeof import('../../src/lib/core/inventory/ledger')>();
	return {
		...real,
		recomputeAll: async (d: AppDb) => {
			if (recompute.fail) throw new Error('recompute failed');
			await real.recomputeAll(d);
		}
	};
});

import { actions as moneyActions } from '../../src/routes/(app)/settings/money/page.backend';
import { actions as securityActions } from '../../src/routes/(app)/settings/security/page.backend';
import { actions as expensesActions } from '../../src/routes/(app)/settings/expenses/page.backend';
import {
	actions as userActions,
	load as usersLoad
} from '../../src/routes/(app)/settings/users/+page.server';
import {
	actions as deviceActions,
	load as devicesLoad
} from '../../src/routes/(app)/settings/devices/+page.server';
import { testEvent } from './helpers/event';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;

function form(values: Record<string, string | string[]>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values))
		if (Array.isArray(v)) for (const one of v) fd.append(k, one);
		else fd.set(k, v);
	return new Request('http://localhost/x', { method: 'POST', body: fd });
}

async function outcome(p: Promise<unknown>) {
	try {
		return { result: (await p) as any };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e as { status: number; location: string } };
		throw e;
	}
}

let ownerId: string;
beforeEach(async () => {
	db = openDb(':memory:');
	const owner = await createOwner(db, {
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	ownerId = owner.id;
});

const post = (action: unknown, values: Record<string, string>) =>
	outcome((action as Fn)(testEvent({ db, url: '/settings/x', formData: values })));
const saveLocks = (over: Record<string, string> = {}) =>
	post(securityActions.locks, { autoLockMinutes: '5', bakingLockMinutes: '60', ...over });
const saveCost = (over: Record<string, string> = {}) =>
	post(moneyActions.cost, { costWindow: '3', marginWarningPercent: '30', ...over });
const saveTax = (over: Record<string, string>) => post(moneyActions.tax, over);
const saveBarcodes = (over: Record<string, string> = {}) => post(expensesActions.barcodes, over);

describe('settings', () => {
	it('persists autoLockMinutes', async () => {
		const { result } = await saveLocks({ autoLockMinutes: '10' });
		expect(result).toMatchObject({ card: 'locks', saved: true });
		expect((await getSettings(db))!.autoLockMinutes).toBe(10);
	});
	it('persists the margin warning and baking lock', async () => {
		const cost = await saveCost({ marginWarningPercent: '25' });
		const locks = await saveLocks({ bakingLockMinutes: '90' });
		expect(cost.result).toMatchObject({ saved: true });
		expect(locks.result).toMatchObject({ saved: true });
		expect(await getSettings(db)).toMatchObject({
			marginWarningPercent: 25,
			bakingLockMinutes: 90
		});
	});
	it('rejects blank margin warning and baking lock', async () => {
		const cost = await saveCost({ marginWarningPercent: '' });
		const locks = await saveLocks({ bakingLockMinutes: ' ' });
		expect(cost.result.status).toBe(400);
		expect(locks.result.status).toBe(400);
		expect(cost.result.data.card).toBe('cost');
		expect(cost.result.data.fields.marginWarningPercent).toBe(
			'Margin warning must be a whole number from 0 to 100'
		);
		expect(locks.result.data.fields.bakingLockMinutes).toBe(
			'Baking view auto-lock must be a whole number of minutes from 0 to 240'
		);
		expect(await getSettings(db)).toMatchObject({
			marginWarningPercent: 30,
			bakingLockMinutes: 60
		});
	});
	it('rejects 0 with fields.autoLockMinutes', async () => {
		const { result } = await saveLocks({ autoLockMinutes: '0' });
		expect(result.status).toBe(400);
		expect(result.data.fields.autoLockMinutes).toBeTruthy();
		expect((await getSettings(db))!.autoLockMinutes).toBe(5);
	});
	it('rejects a non-numeric value', async () => {
		const { result } = await saveLocks({ autoLockMinutes: 'abc' });
		expect(result.status).toBe(400);
		expect(result.data.fields.autoLockMinutes).toBeTruthy();
	});
	it('saving one card leaves the others alone', async () => {
		await saveCost({ costWindow: '4', marginWarningPercent: '40' });
		await saveLocks({ autoLockMinutes: '9' });
		expect(await getSettings(db)).toMatchObject({
			costWindow: 4,
			marginWarningPercent: 40,
			autoLockMinutes: 9,
			bakingLockMinutes: 60
		});
	});
});

describe('sales tax setting', () => {
	it('saves included tax at 7.25%', async () => {
		const { result } = await saveTax({ taxMode: 'included', taxRatePercent: '7.25' });
		expect(result).toMatchObject({ saved: true });
		expect(await getSettings(db)).toMatchObject({ taxMode: 'included', taxRateBps: 725 });
	});
	it('saves a blank rate as 0%', async () => {
		const { result } = await saveTax({ taxMode: 'added', taxRatePercent: '' });
		expect(result).toMatchObject({ saved: true });
		expect(await getSettings(db)).toMatchObject({ taxMode: 'added', taxRateBps: 0 });
	});
	it('refuses an unknown tax mode', async () => {
		const { result } = await saveTax({ taxMode: 'bogus' });
		expect(result.status).toBe(400);
		expect(result.data.fields.taxMode).toBeTruthy();
	});
	it('refuses a rate over 25%', async () => {
		const { result } = await saveTax({ taxMode: 'added', taxRatePercent: '30' });
		expect(result.status).toBe(400);
		expect(result.data.fields.taxRateBps).toBe('Tax rate must be 0 to 25%');
	});
});

describe('barcode lookup setting', () => {
	it('stores a ticked box as true and an unchecked one as false', async () => {
		await saveBarcodes({ barcodeLookup: 'on' });
		expect((await getSettings(db))!.barcodeLookup).toBe(true);
		await saveBarcodes();
		expect((await getSettings(db))!.barcodeLookup).toBe(false);
	});
});

describe('users', () => {
	const create = (over: Record<string, string | string[]> = {}) =>
		outcome(
			(userActions.create as unknown as Fn)({
				request: form({
					username: 'sam',
					displayName: 'Sam',
					password: 'helperpass1',
					areas: 'selling',
					...over
				})
			})
		);

	it('creates a Selling user who appears with hasPin false', async () => {
		const { result } = await create();
		expect(result).toMatchObject({ success: true });
		const data = (await (usersLoad as unknown as Fn)({
			url: new URL('http://localhost/settings/users'),
			locals: { user: null }
		})) as any;
		const sam = data.items.find((u: any) => u.username === 'sam');
		expect(sam).toMatchObject({
			areas: 'Selling',
			detail: 'Selling · No PIN yet',
			canDisable: true,
			disabled: false
		});
	});
	it('keeps the ticked areas, in order', async () => {
		await create({ areas: ['money', 'bogus', 'kitchen'] });
		expect((await listUsers(db)).find((u) => u.username === 'sam')!.areas).toEqual([
			'kitchen',
			'money'
		]);
	});
	it('needs at least one area, and keeps what was typed', async () => {
		const { result } = await create({ areas: ['bogus'] });
		expect(result.status).toBe(400);
		expect(result.data.fields.areas).toBe('Tick at least one area.');
		expect(result.data.values).toEqual({ username: 'sam', displayName: 'Sam', areas: '' });
		expect((await listUsers(db)).some((u) => u.username === 'sam')).toBe(false);
	});
	it('a failed post sends the ticked areas back', async () => {
		const { result } = await create({ password: 'short', areas: ['orders', 'selling'] });
		expect(result.status).toBe(400);
		expect(result.data.values.areas).toBe('selling,orders');
	});
	it('returns field errors for a bad password', async () => {
		const { result } = await create({ password: 'short' });
		expect(result.status).toBe(400);
		expect(result.data.fields.password).toBeTruthy();
	});
	it('disable on the only Admin fails with fields.user', async () => {
		const { result } = await outcome(
			(userActions.disable as unknown as Fn)({ request: form({ userId: ownerId }) })
		);
		expect(result.status).toBe(400);
		expect(result.data.fields.user).toBeTruthy();
	});
	it('resetPassword changes the password', async () => {
		const { result } = await outcome(
			(userActions.resetPassword as unknown as Fn)({
				request: form({ userId: ownerId, password: 'newpassword1' }),
				locals: { session: null }
			})
		);
		expect(result).toMatchObject({ success: true });
		const { authenticate } = await import('../../src/lib/server/users');
		expect(await authenticate(db, 'quinn', 'newpassword1')).not.toBeNull();
	});
});

describe('resetPassword sessions', () => {
	const reset = (userId: string, currentId: string | null) =>
		outcome(
			(userActions.resetPassword as unknown as Fn)({
				request: form({ userId, password: 'newpassword1' }),
				locals: { session: currentId ? { id: currentId } : null }
			})
		);
	const opts = () => ({
		now: Date.now(),
		autoLockMinutes: 5,
		bakingLockMinutes: 60,
		area: 'app' as const
	});

	it("signs out the target user's devices but not the caller's", async () => {
		const { createUser } = await import('../../src/lib/server/users');
		const helper = await createUser(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'helperpass1',
			areas: ['selling']
		});
		const h1 = createSession(db, helper.id, { userAgent: 'A', now: Date.now() });
		const h2 = createSession(db, helper.id, { userAgent: 'B', now: Date.now() });
		const mine = createSession(db, ownerId, { userAgent: 'C', now: Date.now() });
		await reset(helper.id, mine.session.id);
		expect(await validateSessionToken(db, h1.token, opts())).toBeNull();
		expect(await validateSessionToken(db, h2.token, opts())).toBeNull();
		expect(await validateSessionToken(db, mine.token, opts())).not.toBeNull();
	});
	it("keeps the caller's current session when resetting their own password", async () => {
		const mine = createSession(db, ownerId, { userAgent: 'C', now: Date.now() });
		const other = createSession(db, ownerId, { userAgent: 'D', now: Date.now() });
		await reset(ownerId, mine.session.id);
		expect(await validateSessionToken(db, mine.token, opts())).not.toBeNull();
		expect(await validateSessionToken(db, other.token, opts())).toBeNull();
	});
});

describe('devices', () => {
	it('signOut with an empty sessionId returns success false, not a 400', async () => {
		const { result } = await outcome(
			(deviceActions.signOut as unknown as Fn)({
				request: form({ sessionId: '' }),
				locals: { session: null },
				cookies: { delete: vi.fn() }
			})
		);
		expect(result).toEqual({ success: false });
	});
	it('signOut with a missing sessionId returns success false', async () => {
		const { result } = await outcome(
			(deviceActions.signOut as unknown as Fn)({
				request: form({}),
				locals: { session: null },
				cookies: { delete: vi.fn() }
			})
		);
		expect(result).toEqual({ success: false });
	});
	it('signing out another session invalidates only that one', async () => {
		const a = createSession(db, ownerId, { userAgent: 'A', now: Date.now() });
		const b = createSession(db, ownerId, { userAgent: 'B', now: Date.now() });
		const opts = {
			now: Date.now(),
			autoLockMinutes: 5,
			bakingLockMinutes: 60,
			area: 'app' as const
		};
		const current = (await validateSessionToken(db, a.token, opts))!;
		const cookies = { delete: vi.fn() };
		const { result } = await outcome(
			(deviceActions.signOut as unknown as Fn)({
				request: form({ sessionId: b.session.id }),
				locals: { user: current.user, session: current.session },
				cookies
			})
		);
		expect(result).toMatchObject({ success: true });
		expect(await validateSessionToken(db, b.token, opts)).toBeNull();
		expect(await validateSessionToken(db, a.token, opts)).not.toBeNull();
		expect(cookies.delete).not.toHaveBeenCalled();
	});
	it('signing out the current device clears the cookie and redirects', async () => {
		const a = createSession(db, ownerId, { userAgent: 'A', now: Date.now() });
		const cookies = { delete: vi.fn() };
		const { redirect } = await outcome(
			(deviceActions.signOut as unknown as Fn)({
				request: form({ sessionId: a.session.id }),
				locals: { session: { id: a.session.id } },
				cookies
			})
		);
		expect(redirect).toMatchObject({ status: 303, location: '/login' });
		expect(cookies.delete).toHaveBeenCalled();
	});
	it('load marks the current device and shows relative time', async () => {
		const a = createSession(db, ownerId, { userAgent: 'A', now: Date.now() });
		const data = (await (devicesLoad as unknown as Fn)({
			locals: { session: { id: a.session.id } }
		})) as any;
		expect(data.sessions).toHaveLength(1);
		expect(data.sessions[0]).toMatchObject({ current: true, lastActive: 'just now' });
	});
});

describe('settings cost window recompute', () => {
	it('rolls the settings change back when the recompute fails', async () => {
		recompute.fail = true;
		try {
			await expect(saveCost({ costWindow: '1' })).rejects.toThrow('recompute failed');
		} finally {
			recompute.fail = false;
		}
		expect((await getSettings(db))!.costWindow).toBe(3);
	});

	it('recomputes item caches when the business costWindow changes', async () => {
		const { createItem, getItem } = await import('../../src/lib/core/inventory/items');
		const { recordOpening } = await import('../../src/lib/core/inventory/ledger');
		const item = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		for (const [i, c] of [0.2, 0.9].entries())
			await recordOpening(db, {
				itemId: item.id,
				qtyBase: 10,
				unitCostCents: c,
				occurredAt: 1000 + i,
				userId: null
			});
		expect((await getItem(db, item.id))!.avgCostCentsPerBase).toBeCloseTo(0.55);
		const r = await saveCost({ costWindow: '1' });
		expect(r.result.saved).toBe(true);
		expect((await getItem(db, item.id))!.avgCostCentsPerBase).toBe(0.9);
	});
});
