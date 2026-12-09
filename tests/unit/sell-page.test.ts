import { createOwner } from '../../src/lib/server/users';
import { getUser } from '../../src/lib/core/users';
import { createProduct, setProductForSale } from '../../src/lib/core/products/products';
import { setMenuQty } from '../../src/lib/core/events/menu';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createEvent } from '../../src/lib/core/events/events';
import { listPaymentTypes, saveSavedDiscount } from '../../src/lib/core/selling/setup';
import { getSale } from '../../src/lib/core/selling/sales';
import { applyOps } from '../../src/lib/core/selling/sync';
import { setTill } from '../../src/lib/core/selling/till';
import { priceSale } from '../../src/lib/sale-math';
import { parseDiscountText } from '../../src/lib/discount-text';
import { todayYmd } from '../../src/lib/dates';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as pageLoad } from '../../src/routes/sell/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

let ownerId: string;
let cookie: string;
let card: string;

beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 250, taxable: true, forSale: true })
	).id;
	await addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
	card = (await listPaymentTypes(db)).find((p) => p.label === 'Card')!.id;
});

const locals = async () => ({
	user: await getUser(db, ownerId),
	session: { id: 's', selling: true }
});
/** The page load waits on its layout; here the layout has nothing to say. */
const load = (event: object) =>
	pageLoad({ parent: async () => ({}), depends: () => {}, ...event } as never);

describe('/sell page', () => {
	it('load has no cost fields', async () => {
		await saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		await createEvent(db, {
			name: 'Fair',
			date: todayYmd('UTC', new Date()),
			boothFeeCents: 4000
		});
		const data = await load({ locals: await locals(), cookies: { get: () => undefined } } as never);
		const json = JSON.stringify(data);
		expect(json).not.toMatch(/cost|margin/i);
		expect(data).toMatchObject({
			products: [
				{ id: cookie, name: 'Cookie', priceCents: 250, fresh: 10, frozen: 0, taxable: true }
			],
			events: [{ name: 'Fair', tax: { mode: 'off' } }],
			today: todayYmd('UTC', new Date()),
			timezone: 'UTC',
			todayCount: 0,
			defaultTax: { mode: 'off' }
		});
		expect(data).not.toHaveProperty('event');
		expect(data).not.toHaveProperty('needsChoice');
		expect(data).not.toHaveProperty('flash');
		expect((data as { paymentTypes: unknown[] }).paymentTypes.length).toBeGreaterThan(0);
		expect((data as { savedDiscounts: unknown[] }).savedDiscounts).toHaveLength(1);
	});

	it('a saved 10% discount prices like the server', async () => {
		const d = await saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		const loaded = (await load({
			locals: await locals(),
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
		const r = await applyOps(
			db,
			[
				{
					kind: 'sale',
					id,
					occurredAt: Date.now(),
					eventId: null,
					paymentTypeId: card,
					cashReceivedCents: null,
					saleDiscount,
					tax: { mode: 'off', rateBps: 0 },
					lines: [
						{
							kind: 'product',
							productId: cookie,
							qty: 2,
							listPriceCents: 250,
							taxable: true,
							discount: null
						}
					]
				}
			],
			{ userId: ownerId, now: Date.now() }
		);
		expect(r).toEqual([{ id, status: 'ok' }]);
		expect(client.totalCents).toBe(450);
		expect((await getSale(db, id))?.totalCents).toBe(client.totalCents);
	});

	it("lists each of today's events with its own tax", async () => {
		const date = todayYmd('UTC', new Date());
		await createEvent(db, { name: 'Morning market', date, boothFeeCents: 0 });
		await createEvent(db, { name: 'Evening fair', date, boothFeeCents: 0 });
		const data = (await load({ locals: await locals() } as never)) as {
			events: { name: string }[];
		};
		expect(data.events.map((e) => e.name).sort()).toEqual(['Evening fair', 'Morning market']);
	});

	it("the load says which of today's tills are started", async () => {
		const date = todayYmd('UTC', new Date());
		const fair = (await createEvent(db, { name: 'Fair', date, boothFeeCents: 0 })).id;
		await setTill(db, {
			eventId: fair,
			day: date,
			field: 'start',
			cents: 10000,
			at: 1,
			userId: null
		});
		const data = (await load({ locals: await locals() } as never)) as {
			tills: { key: string; started: boolean }[];
		};
		expect(data.tills).toEqual([
			{ key: `event:${fair}`, started: true },
			{ key: `day:${date}`, started: false }
		]);
		expect(JSON.stringify(data.tills)).not.toMatch(/cents|10000/i);
		expect(JSON.stringify(data)).not.toMatch(/cost|margin/i);
	});

	it("sell load gives each of today's events its menu, without not-for-sale products", async () => {
		const date = todayYmd('UTC', new Date());
		const fair = (await createEvent(db, { name: 'Fair', date, boothFeeCents: 0 })).id;
		const bare = (await createEvent(db, { name: 'Bare', date, boothFeeCents: 0 })).id;
		const brownie = (
			await createProduct(db, {
				name: 'Brownie',
				priceCents: 300,
				taxable: true,
				forSale: true
			})
		).id;
		const tin = (
			await createProduct(db, {
				name: 'Tin',
				priceCents: 900,
				taxable: true,
				forSale: true
			})
		).id;
		await setMenuQty(db, fair, brownie, 6);
		await setMenuQty(db, fair, tin, 2);
		await setMenuQty(db, fair, cookie, 12);
		await setProductForSale(db, tin, false);
		const data = (await load({ locals: await locals() } as never)) as {
			events: { id: string; menu: string[] }[];
		};
		expect(JSON.stringify(data)).not.toMatch(/cost|margin/i);
		const byId = new Map(data.events.map((e) => [e.id, e.menu]));
		expect(byId.get(fair)).toEqual([brownie, cookie]);
		expect(byId.get(bare)).toEqual([]);
	});
});
