import type Database from 'better-sqlite3';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner, getUser } from '../../src/lib/server/users';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createEvent } from '../../src/lib/server/events/events';
import { listPaymentTypes, saveSavedDiscount } from '../../src/lib/server/selling/setup';
import { getSale } from '../../src/lib/server/selling/sales';
import { priceSale } from '../../src/lib/sale-math';
import { parseDiscountText } from '../../src/lib/discount-text';
import { todayYmd } from '../../src/lib/dates';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load as pageLoad } from '../../src/routes/sell/+page.server';

let ownerId: string;
let cookie: string;
let card: string;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
const fresh = (id: string) =>
	(raw().prepare('select fresh_qty f from products where id = ?').get(id) as { f: number }).f;

beforeEach(async () => {
	sets.length = 0;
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
	cookie = createProduct(db, { name: 'Cookie', priceCents: 250, taxable: true, forSale: true }).id;
	addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
	card = listPaymentTypes(db).find((p) => p.label === 'Card')!.id;
});

const sets: unknown[][] = [];
const locals = () => ({ user: getUser(db, ownerId), session: { id: 's', selling: true } });
/** The page load waits on its layout; here the layout has nothing to say. */
const load = (event: object) => pageLoad({ parent: async () => ({}), ...event } as never);

async function post(
	name: 'sell' | 'undo' | 'giveaway' | 'undoGiveaway' | 'chooseEvent',
	fields: Record<string, string | string[]>
) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields))
		for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
	const url = new URL(`http://localhost/sell?/${name}`);
	return (await actions[name]({
		request: new Request(url, { method: 'POST', body: fd }),
		url,
		locals: locals(),
		cookies: { get: () => undefined, set: (...a: unknown[]) => sets.push(a), delete: () => {} }
	} as never)) as Record<string, unknown> & { status?: number; data?: Record<string, unknown> };
}

const sell = (id: string, qty = 2) =>
	post('sell', {
		sale: JSON.stringify({
			id,
			eventId: null,
			paymentTypeId: card,
			cashReceivedCents: null,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: cookie, qty, discount: null }]
		})
	});

describe('/sell page', () => {
	it('load has no cost fields', async () => {
		saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		createEvent(db, {
			name: 'Fair',
			date: todayYmd('UTC', new Date()),
			boothFeeCents: 4000
		});
		const data = await load({ locals: locals(), cookies: { get: () => undefined } } as never);
		const json = JSON.stringify(data);
		expect(json).not.toMatch(/cost|margin/i);
		expect(data).toMatchObject({
			products: [
				{ id: cookie, name: 'Cookie', priceCents: 250, fresh: 10, frozen: 0, taxable: true }
			],
			events: [{ name: 'Fair' }],
			event: { name: 'Fair' },
			todayCount: 0,
			tax: { mode: 'off' }
		});
		expect((data as { paymentTypes: unknown[] }).paymentTypes.length).toBeGreaterThan(0);
		expect((data as { savedDiscounts: unknown[] }).savedDiscounts).toHaveLength(1);
	});

	it('sell records a sale and returns it', async () => {
		const id = crypto.randomUUID();
		const r = await sell(id);
		expect(r).toMatchObject({
			sale: { id, totalCents: 500, paymentLabel: 'Card', summary: '2 Cookie' }
		});
		expect(JSON.stringify(r)).not.toMatch(/cost|margin/i);
		expect(getSale(db, id)?.createdBy).toBe(ownerId);
		expect(fresh(cookie)).toBe(8);
	});

	it('sell with a repeated id returns the first sale', async () => {
		const id = crypto.randomUUID();
		await sell(id, 2);
		const again = await sell(id, 5);
		expect(again).toMatchObject({ sale: { id, totalCents: 500 } });
		expect(fresh(cookie)).toBe(8);
	});

	it('sell refuses a sale it cannot use with a message', async () => {
		const r = await post('sell', {
			sale: JSON.stringify({ id: crypto.randomUUID(), paymentTypeId: card, lines: [] })
		});
		expect(r).toMatchObject({ status: 400, data: { sellMessage: 'Add something to the sale' } });
		expect(await post('sell', { sale: 'not json' })).toMatchObject({ status: 400 });
	});

	it('undo voids the sale', async () => {
		const id = crypto.randomUUID();
		await sell(id);
		expect(await post('undo', { id })).toMatchObject({ undone: id });
		expect(getSale(db, id)).toMatchObject({ voidReason: 'Undone' });
		expect(fresh(cookie)).toBe(10);
		const loaded = await load({ locals: locals(), cookies: { get: () => undefined } } as never);
		expect(loaded).toMatchObject({ todayCount: 0 });
		expect(await post('undo', { id })).toMatchObject({ status: 400 });
	});

	it('a saved 10% discount prices like the server', async () => {
		const d = saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		const loaded = (await load({
			locals: locals(),
			cookies: { get: () => undefined }
		} as never)) as {
			savedDiscounts: { kind: string; value: number; label: string }[];
		};
		const chip = loaded.savedDiscounts.find((x) => x.label === d.label)!;
		const saleDiscount = parseDiscountText(`${chip.value / 100}%`);
		expect(saleDiscount).toEqual({ kind: 'percent', bps: 1000 });
		const client = priceSale(
			[{ qty: 2, listPriceCents: 250, taxable: true, discount: null }],
			saleDiscount,
			{ mode: 'off', rateBps: 0 }
		);
		const id = crypto.randomUUID();
		const r = await post('sell', {
			sale: JSON.stringify({
				id,
				eventId: null,
				paymentTypeId: card,
				cashReceivedCents: null,
				saleDiscount,
				lines: [{ kind: 'product', productId: cookie, qty: 2, discount: null }]
			})
		});
		expect(client.totalCents).toBe(450);
		expect(r).toMatchObject({ sale: { totalCents: client.totalCents } });
	});

	it('giveaway records write-offs and no sale', async () => {
		const id = crypto.randomUUID();
		const body = { id, eventId: null, lines: [{ productId: cookie, qty: 2 }] };
		const r = await post('giveaway', { giveaway: JSON.stringify(body) });
		expect(r).toMatchObject({ gave: 1 });
		expect(
			raw().prepare("select count(*) n from write_offs where kind = 'given_away'").get()
		).toEqual({ n: 1 });
		expect(raw().prepare('select count(*) n from sales').get()).toEqual({ n: 0 });
		expect(fresh(cookie)).toBe(8);
		// A retry of the same giveaway does not take stock twice.
		await post('giveaway', { giveaway: JSON.stringify(body) });
		expect(fresh(cookie)).toBe(8);
		expect(await post('giveaway', { giveaway: 'nope' })).toMatchObject({ status: 400 });
		expect(
			await post('giveaway', { giveaway: JSON.stringify({ id: 'x', eventId: null, lines: [] }) })
		).toMatchObject({ status: 400 });
	});

	it('Undo on a giveaway voids its write-offs and puts the stock back', async () => {
		const brownie = createProduct(db, {
			name: 'Brownie',
			priceCents: 300,
			taxable: true,
			forSale: true
		}).id;
		addStockByHand(db, {
			productId: brownie,
			qty: 5,
			unitCostCents: 100,
			frozen: false,
			occurredAt: Date.now() - 60_000,
			userId: null
		});
		const body = {
			id: crypto.randomUUID(),
			eventId: null,
			lines: [
				{ productId: cookie, qty: 2 },
				{ productId: brownie, qty: 1 }
			]
		};
		const r = await post('giveaway', { giveaway: JSON.stringify(body) });
		expect(r).toMatchObject({ gave: 2, ids: [`${body.id}:1`, `${body.id}:2`] });
		expect([fresh(cookie), fresh(brownie)]).toEqual([8, 4]);
		const ids = r.ids as string[];
		expect(await post('undoGiveaway', { id: ids })).toMatchObject({ undoneGiveaway: 2 });
		expect([fresh(cookie), fresh(brownie)]).toEqual([10, 5]);
		expect(
			raw().prepare("select count(*) n from write_offs where void_reason = 'Undone'").get()
		).toEqual({ n: 2 });
		// Twice, or nothing to undo: a 400, nothing changes.
		expect(await post('undoGiveaway', { id: ids })).toMatchObject({ status: 400 });
		expect(await post('undoGiveaway', {})).toMatchObject({ status: 400 });
		expect(await post('undoGiveaway', { id: 'nope' })).toMatchObject({ status: 400 });
	});

	it('Undo on a giveaway is only for 5 minutes', async () => {
		const body = { id: crypto.randomUUID(), eventId: null, lines: [{ productId: cookie, qty: 1 }] };
		const r = await post('giveaway', { giveaway: JSON.stringify(body) });
		raw()
			.prepare('update write_offs set created_at = ?')
			.run(Date.now() - 6 * 60_000);
		const late = await post('undoGiveaway', { id: r.ids as string[] });
		expect(late).toMatchObject({ status: 400 });
		expect(late.data?.undoMessage).toMatch(/Too late/);
		expect(fresh(cookie)).toBe(9);
	});

	it('two events today and no cookie asks which event', async () => {
		const date = todayYmd('UTC', new Date());
		const a = createEvent(db, { name: 'Morning market', date, boothFeeCents: 0 });
		createEvent(db, { name: 'Evening fair', date, boothFeeCents: 0 });
		const ask = (await load({ locals: locals(), cookies: { get: () => undefined } } as never)) as {
			needsChoice: boolean;
			event: unknown;
			events: unknown[];
		};
		expect(ask).toMatchObject({ needsChoice: true, event: null });
		expect(ask.events).toHaveLength(2);

		const picked = (await load({
			locals: locals(),
			cookies: { get: (n: string) => (n === 'sell-event' ? a.id : undefined) }
		} as never)) as { needsChoice: boolean; event: { name: string } };
		expect(picked).toMatchObject({ needsChoice: false, event: { name: 'Morning market' } });
		const none = (await load({
			locals: locals(),
			cookies: { get: (n: string) => (n === 'sell-event' ? 'none' : undefined) }
		} as never)) as { needsChoice: boolean; event: unknown };
		expect(none).toMatchObject({ needsChoice: false, event: null });

		const r = await post('chooseEvent', { eventId: a.id });
		expect(r).toMatchObject({ chosen: a.id });
		expect(sets[0]).toMatchObject([
			'sell-event',
			a.id,
			{ httpOnly: true, path: '/sell', expires: expect.any(Date) }
		]);
		expect(await post('chooseEvent', { eventId: 'bogus' })).toMatchObject({ status: 400 });
	});
});
