import { isHttpError, isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { sessions } from '../../src/lib/core/db/schema';
import {
	createSession,
	enterSelling,
	leaveSelling,
	lockSession,
	type SessionInfo
} from '../../src/lib/server/auth/session';
import { createOwner, createUser, setPin } from '../../src/lib/server/users';
import { getUser } from '../../src/lib/core/users';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { recordSale } from '../../src/lib/core/selling/sales';
import { safeExitTarget } from '../../src/lib/return-to';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as exitActions, load as exitLoad } from '../../src/routes/sell/exit/+page.server';
import { actions as sellActions, load as sellLoad } from '../../src/routes/sell/page.backend';
import { load as leftoversLoad } from '../../src/routes/sell/leftovers/page.backend';
import { load as sellLayoutLoad } from '../../src/routes/sell/layout.backend';
import { backendEvent } from '../../src/lib/backend/server/event';
import { GET as enterGet } from '../../src/routes/sell/enter/+server';
import { actions as unlockActions } from '../../src/routes/unlock/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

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

const row = async (id: string) => await db.select().from(sessions).where(eq(sessions.id, id)).get();

function sellingSession(userId: string) {
	const { session } = createSession(db, userId, { userAgent: '', now: Date.now() });
	enterSelling(db, session.id, Date.now());
	return { ...session, selling: true } as SessionInfo;
}

type Outcome =
	{ redirect: string } | { status: number; data?: Record<string, unknown> } | { data: unknown };

/** What an action or load did: its data, a failure's status and data, a redirect or an error. */
async function settle(run: () => unknown): Promise<Outcome> {
	try {
		const r = (await run()) as { status?: number; data?: Record<string, unknown> } | undefined;
		if (r && typeof r.status === 'number') return { status: r.status, data: r.data };
		return { data: r };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e.location };
		if (isHttpError(e)) return { status: e.status };
		throw e;
	}
}

const cookiesOf = (cleared: string[]) => ({
	delete: (k: string) => cleared.push(k),
	set: () => {},
	get: () => undefined
});

async function post(
	action: (e: never) => unknown,
	path: string,
	session: SessionInfo,
	fields: Record<string, string>,
	cleared: string[] = []
): Promise<Outcome> {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	const url = new URL('http://localhost' + path);
	const user = await getUser(db, session.userId);
	return settle(() =>
		action({
			request: new Request(url, { method: 'POST', body: fd }),
			url,
			locals: { session, user },
			cookies: cookiesOf(cleared)
		} as never)
	);
}

/** The backend event the server builds for this session's request for the page at `path`. */
async function backend(
	session: SessionInfo,
	routeId: string,
	path: string,
	{ isDataRequest = false, cleared = [] as string[] } = {}
) {
	const url = new URL('http://localhost' + path);
	const user = await getUser(db, session.userId);
	return backendEvent(
		{ locals: { session, user }, url, cookies: cookiesOf(cleared) } as never,
		routeId,
		{},
		url,
		isDataRequest
	);
}

const exit = (s: SessionInfo, pin: string, to?: string, cleared?: string[]) =>
	post(
		exitActions.default as never,
		'/sell/exit' + (to === undefined ? '' : '?to=' + encodeURIComponent(to)),
		s,
		{ pin },
		cleared
	);
async function reveal(s: SessionInfo, pin: string, cleared: string[] = []) {
	const formData = new FormData();
	formData.set('pin', pin);
	const e = await backend(s, '/sell', '/sell?/reveal', { cleared });
	return settle(() => sellActions.reveal({ ...e, formData }));
}

describe('safeExitTarget', () => {
	it.each([
		['/', '/'],
		['/reports', '/reports'],
		['/sales?event=e1', '/sales?event=e1'],
		['/sellx', '/sellx']
	])('accepts %s', (v, out) => expect(safeExitTarget(v)).toBe(out));

	it.each([
		'//evil.com',
		'/\\evil.com',
		'https://evil.com',
		'reports',
		'/sell',
		'/sell/exit',
		'/sell?x=1',
		'/sell/../sell/exit',
		'/.//evil.com',
		'/..//evil.com',
		'/a/..//evil.com',
		'/%2e//evil.com',
		'/%2E%2E//evil.com',
		'/%2F%2Fevil.com',
		'/%5Cevil.com',
		'/reports/./x',
		'/%73ell',
		'/reports\n',
		'',
		null,
		undefined,
		42
	])('rejects %j', (v) => expect(safeExitTarget(v)).toBeNull());
});

describe('entering Selling mode', () => {
	const owner = () => createSession(db, ownerId, { userAgent: '', now: Date.now() }).session;
	const selling = (s: SessionInfo) => ({ ...s, selling: true }) as SessionInfo;

	it('opening /sell puts an owner session in Selling mode once', async () => {
		const session = owner();
		await sellLoad(await backend(session, '/sell', '/sell'));
		const first = (await row(session.id))!.sellingAt;
		expect(first).not.toBeNull();
		await sellLoad(await backend(selling(session), '/sell', '/sell'));
		expect((await row(session.id))!.sellingAt).toBe(first);
	});

	it('opening End of day enters it too', async () => {
		const session = owner();
		await leftoversLoad(await backend(session, '/sell/leftovers', '/sell/leftovers'));
		expect((await row(session.id))!.sellingAt).not.toBeNull();
	});

	it('a data request (a link preload, say) does not enter: it goes by way of /sell/enter', async () => {
		const session = owner();
		for (const [load, routeId] of [
			[sellLoad, '/sell'],
			[leftoversLoad, '/sell/leftovers']
		] as const) {
			const e = await backend(session, routeId, routeId, { isDataRequest: true });
			expect(await settle(() => load(e))).toEqual({ redirect: '/sell/enter' });
		}
		expect((await row(session.id))!.sellingAt).toBeNull();
		// Already selling: a data request just loads.
		const e = await backend(selling(session), '/sell', '/sell', { isDataRequest: true });
		expect(await settle(() => sellLoad(e))).toMatchObject({ data: { currency: 'USD' } });
	});

	it('/sell/enter enters Selling mode and goes to /sell', async () => {
		const session = owner();
		const thrown = await Promise.resolve()
			.then(async () =>
				enterGet({ locals: { session, user: await getUser(db, ownerId) } } as never)
			)
			.catch((e) => e);
		expect(isRedirect(thrown) && thrown.location).toBe('/sell');
		expect((await row(session.id))!.sellingAt).not.toBeNull();
		const helper = createSession(db, helperId, { userAgent: '', now: Date.now() }).session;
		const helperUser = (await getUser(db, helperId))!;
		await Promise.resolve()
			.then(() => enterGet({ locals: { session: helper, user: helperUser } } as never))
			.catch((e) => e);
		expect((await row(helper.id))!.sellingAt).toBeNull();
	});

	it('the exit page itself does not enter Selling mode', async () => {
		const session = owner();
		// The bar's load runs for every selling page, the exit page's included.
		expect(
			await settle(async () => sellLayoutLoad(await backend(session, '/sell/exit', '/sell/exit')))
		).toMatchObject({ data: { sellingOnly: false, canSeeTotal: true } });
		await exitLoad({ locals: { session, user: await getUser(db, ownerId) } } as never);
		expect((await row(session.id))!.sellingAt).toBeNull();
	});

	it("the bar's load never enters it, even on a full visit to /sell", async () => {
		const session = owner();
		await sellLayoutLoad(await backend(session, '/sell', '/sell'));
		expect((await row(session.id))!.sellingAt).toBeNull();
	});

	it('a helper session is not marked', async () => {
		const session = createSession(db, helperId, { userAgent: '', now: Date.now() }).session;
		await sellLoad(await backend(session, '/sell', '/sell'));
		await sellLoad(await backend(session, '/sell', '/sell', { isDataRequest: true }));
		expect((await row(session.id))!.sellingAt).toBeNull();
	});

	it('leaveSelling clears it', async () => {
		const s = sellingSession(ownerId);
		leaveSelling(db, s.id);
		expect((await row(s.id))!.sellingAt).toBeNull();
	});
});

describe('/sell/exit', () => {
	it('exit with the right PIN leaves Selling mode and goes to the safe target', async () => {
		const s = sellingSession(ownerId);
		expect(await exit(s, '1234', '/reports')).toEqual({ redirect: '/reports' });
		expect((await row(s.id))!.sellingAt).toBeNull();

		const t = sellingSession(ownerId);
		expect(await exit(t, '1234', '//evil.com')).toEqual({ redirect: '/' });
		const u = sellingSession(ownerId);
		expect(await exit(u, '1234', '/sell/leftovers')).toEqual({ redirect: '/' });
		const v = sellingSession(ownerId);
		expect(await exit(v, '1234')).toEqual({ redirect: '/' });
	});

	it('a wrong PIN stays in Selling mode and says how many tries are left', async () => {
		const s = sellingSession(ownerId);
		expect(await exit(s, '0000', '/')).toEqual({
			status: 400,
			data: { message: 'Wrong PIN', remaining: 4 }
		});
		expect((await row(s.id))!.sellingAt).not.toBeNull();
		expect((await row(s.id))!.failedPinAttempts).toBe(1);
	});

	it('five wrong PINs at exit sign the device out', async () => {
		const s = sellingSession(ownerId);
		for (let i = 0; i < 4; i++) expect(await exit(s, '0000')).toMatchObject({ status: 400 });
		const cleared: string[] = [];
		expect(await exit(s, '0000', '/', cleared)).toEqual({ redirect: '/login?reason=pin' });
		expect(await row(s.id)).toBeUndefined();
		expect(cleared).toContain('session');
	});

	it('a Selling-only user cannot exit', async () => {
		const { session } = createSession(db, helperId, { userAgent: '', now: Date.now() });
		expect(await exit(session, '5678')).toEqual({ status: 403 });
	});

	it('a Selling-only user opening /sell/exit goes back to /sell', async () => {
		const { session } = createSession(db, helperId, { userAgent: '', now: Date.now() });
		let to: string | undefined;
		try {
			await exitLoad({ locals: { session, user: await getUser(db, helperId) } } as never);
		} catch (e) {
			if (isRedirect(e)) to = e.location;
			else throw e;
		}
		expect(to).toBe('/sell');
	});

	it('a Selling and Orders user with the right PIN exits', async () => {
		const id = (
			await createUser(db, {
				username: 'joan',
				displayName: 'Jo',
				password: 'password123',
				areas: ['selling', 'orders']
			})
		).id;
		await setPin(db, id, '4321');
		const s = sellingSession(id);
		expect(await exit(s, '4321', '/orders')).toEqual({ redirect: '/orders' });
		expect((await row(s.id))!.sellingAt).toBeNull();
	});
});

describe('reveal', () => {
	async function sell(cents: number) {
		const card = (await listPaymentTypes(db)).find((p) => p.label === 'Card')!.id;
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [
				{ kind: 'other', description: 'x', amountCents: cents, taxable: false, discount: null }
			],
			userId: null
		});
	}

	it("reveal shows today's total to an owner and refuses a helper", async () => {
		await sell(450);
		await sell(1225);
		const s = sellingSession(ownerId);
		expect(await reveal(s, '1234')).toEqual({ data: { todayTotalText: '$16.75' } });
		// Nothing is stored for the reveal: the session row is unchanged apart from the counter.
		expect((await row(s.id))!.sellingAt).not.toBeNull();

		const { session: h } = createSession(db, helperId, { userAgent: '', now: Date.now() });
		expect(await reveal(h, '5678')).toEqual({ status: 403 });
	});

	it('a wrong PIN reveals nothing and counts toward the same limit as exit', async () => {
		await sell(450);
		const s = sellingSession(ownerId);
		const wrong = await reveal(s, '0000');
		expect(wrong).toMatchObject({ status: 400, data: { remaining: 4 } });
		expect(JSON.stringify(wrong)).not.toContain('4.50');
		await reveal(s, '0000');
		for (let i = 0; i < 2; i++) expect(await exit(s, '0000')).toMatchObject({ status: 400 });
		const cleared: string[] = [];
		expect(await reveal(s, '0000', cleared)).toEqual({ redirect: '/login?reason=pin' });
		expect(await row(s.id)).toBeUndefined();
		expect(cleared).toEqual(['session']);
	});
});

describe('unlock while selling', () => {
	it('a locked selling owner returns to /sell after unlocking, not the app', async () => {
		const s = sellingSession(ownerId);
		lockSession(db, s.id, Date.now());
		const out = await post(
			unlockActions.default as never,
			'/unlock?returnTo=' + encodeURIComponent('/make/abc'),
			{ ...s, locked: true },
			{ pin: '1234' }
		);
		expect(out).toEqual({ redirect: '/sell' });
		expect((await row(s.id))!.sellingAt).not.toBeNull();
	});
	it('a user who lost Selling goes to Home after unlocking, not /sell', async () => {
		const { id } = await createUser(db, {
			username: 'ord',
			displayName: 'Ord',
			password: 'helperpass2',
			areas: ['orders']
		});
		await setPin(db, id, '2468');
		const s = sellingSession(id);
		lockSession(db, s.id, Date.now());
		const out = await post(
			unlockActions.default as never,
			'/unlock',
			{ ...s, locked: true },
			{
				pin: '2468'
			}
		);
		expect(out).toEqual({ redirect: '/' });
	});
});
