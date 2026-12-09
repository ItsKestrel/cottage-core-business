import type Database from 'better-sqlite3';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct, updateProduct } from '../../src/lib/core/products/products';
import { addStockByHand, recordCount } from '../../src/lib/core/products/stock';
import { createEvent } from '../../src/lib/core/events/events';
import { archivePaymentType, listPaymentTypes } from '../../src/lib/core/selling/setup';
import {
	getSale,
	giveawayIds,
	listSales,
	recordGiveaway,
	recordSale,
	setSaleEvent,
	todaySummary,
	voidSale,
	type SaleInput
} from '../../src/lib/core/selling/sales';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 15);
let db: CoreDb;
let cookie: string;
let cash: string;
let card: string;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
const stock = (id: string) =>
	raw()
		.prepare('select fresh_qty f, frozen_qty z, needs_count_at n from products where id = ?')
		.get(id) as { f: number; z: number; n: number | null };
const movements = (type: string) =>
	(
		raw()
			.prepare('select count(*) c from product_movements where type = ? and voided_at is null')
			.get(type) as { c: number }
	).c;

async function addStock(productId: string, qty: number, cost: number, frozen = false) {
	await addStockByHand(db, {
		productId,
		qty,
		unitCostCents: cost,
		frozen,
		occurredAt: NOW - 60_000,
		userId: null
	});
}

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true })
	).id;
	await addStock(cookie, 10, 120);
	const pays = await listPaymentTypes(db);
	cash = pays.find((p) => p.isCash)!.id;
	card = pays.find((p) => p.label === 'Card')!.id;
});

const sale = (over: Partial<SaleInput> = {}): SaleInput => ({
	id: crypto.randomUUID(),
	occurredAt: NOW,
	eventId: null,
	paymentTypeId: card,
	saleDiscount: null,
	lines: [{ kind: 'product', productId: cookie, qty: 1, discount: null }],
	userId: null,
	...over
});

describe('sales', () => {
	it('records a sale with list price, charged amount and cost fixed on each line', async () => {
		const s = await recordSale(
			db,
			sale({
				lines: [
					{ kind: 'product', productId: cookie, qty: 2, discount: { kind: 'amount', cents: 100 } }
				]
			})
		);
		expect(s).toMatchObject({
			paymentLabel: 'Card',
			subtotalCents: 600,
			discountCents: 100,
			totalCents: 500,
			taxMode: 'off',
			costCents: 240,
			costIncomplete: false,
			cashReceivedCents: null
		});
		expect(s.lines).toHaveLength(1);
		expect(s.lines[0]).toMatchObject({
			kind: 'product',
			description: 'Cookie',
			qty: 2,
			listPriceCents: 300,
			lineDiscountKind: 'amount',
			lineDiscountValue: 100,
			discountCents: 100,
			chargedCents: 500,
			taxable: true,
			unitCostCents: 120,
			costCents: 240
		});
		expect(stock(cookie).f).toBe(8);

		await updateProduct(db, cookie, {
			name: 'Cookie',
			priceCents: 500,
			taxable: false,
			forSale: true
		});
		await addStock(cookie, 10, 400);
		const again = (await getSale(db, s.id))!;
		expect(again.lines[0]).toMatchObject({
			listPriceCents: 300,
			chargedCents: 500,
			unitCostCents: 120
		});
		expect(again.totalCents).toBe(500);
	});

	it('marks cost incomplete when a product has no cost', async () => {
		const bare = (
			await createProduct(db, {
				name: 'Bare',
				priceCents: 200,
				taxable: true,
				forSale: true
			})
		).id;
		const s = await recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: bare, qty: 1, discount: null }] })
		);
		expect(s.costIncomplete).toBe(true);
		expect(s.lines[0].unitCostCents).toBeNull();
		expect(s.costCents).toBe(0);
	});

	it('records a sale once when the same id is posted twice', async () => {
		const input = sale({ paymentTypeId: cash, cashReceivedCents: 500 });
		const first = await recordSale(db, input);
		const second = await recordSale(db, input);
		expect(second).toEqual(first);
		expect(await listSales(db, { from: NOW - 1000, to: NOW + 1000 })).toHaveLength(1);
		expect(movements('sale')).toBe(1);
		expect(stock(cookie).f).toBe(9);
		expect(await todaySummary(db, NOW)).toEqual({ count: 1, totalCents: 300 });
	});

	it('takes fresh first, then frozen, then goes below zero and flags a count', async () => {
		const muffin = (
			await createProduct(db, {
				name: 'Muffin',
				priceCents: 400,
				taxable: true,
				forSale: true
			})
		).id;
		await addStock(muffin, 3, 100);
		await addStock(muffin, 2, 100, true);
		await recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: muffin, qty: 2, discount: null }] })
		);
		expect(stock(muffin)).toEqual({ f: 1, z: 2, n: null });
		await recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: muffin, qty: 4, discount: null }] })
		);
		expect(stock(muffin)).toEqual({ f: -1, z: 0, n: NOW });
	});

	it('uses the event tax rate', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 700 });
		const fair = await createEvent(db, { name: 'Fair', date: '2026-11-27', taxRateBps: 650 });
		const s = await recordSale(db, sale({ eventId: fair.id }));
		expect(s).toMatchObject({ eventId: fair.id, taxRateBps: 650, taxCents: 20, totalCents: 320 });
		expect(s.lines[0].taxCents).toBe(20);
	});

	it('stores tax mode and rate so changing settings later leaves the sale alone', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 700 });
		const s = await recordSale(db, sale());
		expect(s).toMatchObject({ taxMode: 'added', taxRateBps: 700, taxCents: 21, totalCents: 321 });
		await updateSettings(db, { taxMode: 'off', taxRateBps: 0 });
		expect(await getSale(db, s.id)).toMatchObject({
			taxMode: 'added',
			taxRateBps: 700,
			taxCents: 21,
			totalCents: 321
		});
	});

	it('an Other line has no stock or cost', async () => {
		const s = await recordSale(
			db,
			sale({
				lines: [
					{
						kind: 'other',
						description: ' Gift box ',
						amountCents: 500,
						taxable: false,
						discount: null
					}
				]
			})
		);
		expect(s.lines[0]).toMatchObject({
			kind: 'other',
			productId: null,
			description: 'Gift box',
			qty: 1,
			listPriceCents: 500,
			chargedCents: 500,
			unitCostCents: null,
			costCents: 0
		});
		expect(s).toMatchObject({ totalCents: 500, costCents: 0, costIncomplete: false });
		expect(movements('sale')).toBe(0);
		expect(stock(cookie).f).toBe(10);
	});

	it('voids only the undone sale', async () => {
		const a = await recordSale(db, sale());
		const b = await recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: cookie, qty: 2, discount: null }] })
		);
		expect(stock(cookie).f).toBe(7);
		await voidSale(db, a.id, 'Undone', NOW + 5);
		expect(await getSale(db, a.id)).toMatchObject({ voidedAt: NOW + 5, voidReason: 'Undone' });
		expect((await getSale(db, b.id))!.voidedAt).toBeNull();
		expect(stock(cookie).f).toBe(8);
		expect(movements('sale')).toBe(1);
		expect(await todaySummary(db, NOW)).toEqual({ count: 1, totalCents: 600 });
		expect((await listSales(db, { from: 0, to: NOW + 1 })).map((s) => s.id)).toEqual([b.id]);
		await expect(voidSale(db, a.id, 'Undone', NOW + 6)).rejects.toThrow(
			'This sale is already voided'
		);
	});

	it('changes only the event tag', async () => {
		const fair = await createEvent(db, { name: 'Fair', date: '2026-11-27' });
		const s = await recordSale(db, sale());
		await setSaleEvent(db, s.id, fair.id);
		expect(await getSale(db, s.id)).toMatchObject({ ...s, eventId: fair.id, lines: s.lines });
		expect(await listSales(db, { from: 0, to: NOW + 1, eventId: fair.id })).toHaveLength(1);
		await setSaleEvent(db, s.id, null);
		expect((await getSale(db, s.id))!.eventId).toBeNull();
	});

	it('a giveaway records a write-off at cost with retail value and the event', async () => {
		const fair = await createEvent(db, { name: 'Fair', date: '2026-11-27' });
		const input = {
			id: 'g1',
			occurredAt: NOW,
			eventId: fair.id,
			lines: [{ productId: cookie, qty: 2 }],
			userId: null
		};
		const ids = await recordGiveaway(db, input);
		expect(ids).toEqual(['g1:1']);
		const row = raw().prepare('select * from write_offs where id = ?').get('g1:1');
		expect(row).toMatchObject({
			kind: 'given_away',
			subject: 'product',
			product_id: cookie,
			event_id: fair.id,
			qty: 2,
			cost_cents: 240,
			retail_cents: 600,
			reason: 'Sample',
			occurred_at: NOW
		});
		expect(movements('write_off')).toBe(1);
		expect(stock(cookie).f).toBe(8);
		expect(await recordGiveaway(db, input)).toEqual(['g1:1']);
		expect(stock(cookie).f).toBe(8);
		expect(await todaySummary(db, NOW)).toEqual({ count: 0, totalCents: 0 });
	});

	it('refuses cash received below the total', async () => {
		await expect(
			recordSale(db, sale({ paymentTypeId: cash, cashReceivedCents: 200 }))
		).rejects.toThrow('That is less than the total');
		const ok = await recordSale(db, sale({ paymentTypeId: cash, cashReceivedCents: 500 }));
		expect(ok.cashReceivedCents).toBe(500);
		const other = await recordSale(db, sale({ cashReceivedCents: 100 }));
		expect(other.cashReceivedCents).toBeNull();
	});

	it('refuses an empty sale, a bad quantity or amount, and an unknown or archived payment type', async () => {
		await expect(recordSale(db, sale({ lines: [] }))).rejects.toThrow('Add something to the sale');
		await expect(
			recordSale(
				db,
				sale({ lines: [{ kind: 'product', productId: cookie, qty: 1.5, discount: null }] })
			)
		).rejects.toThrow('Quantity must be a whole number of 1 or more');
		await expect(
			recordSale(
				db,
				sale({
					lines: [{ kind: 'other', description: '', amountCents: 0, taxable: true, discount: null }]
				})
			)
		).rejects.toThrow('Enter an amount');
		await expect(recordSale(db, sale({ paymentTypeId: 'nope' }))).rejects.toThrow(
			'Choose how they paid'
		);
		expect(stock(cookie).f).toBe(10);
	});

	it('an archived payment type is accepted with its label', async () => {
		const venmo = (await listPaymentTypes(db)).find((p) => p.label === 'Venmo')!;
		await archivePaymentType(db, venmo.id);
		expect((await recordSale(db, sale({ paymentTypeId: venmo.id }))).paymentLabel).toBe('Venmo');
	});

	it('a sale with device prices records the price charged, not the current price', async () => {
		const s = await recordSale(
			db,
			sale({
				lines: [
					{
						kind: 'product',
						productId: cookie,
						qty: 1,
						discount: null,
						listPriceCents: 250,
						taxable: false
					}
				]
			})
		);
		expect(s.lines[0]).toMatchObject({ listPriceCents: 250, taxable: false });
		expect(s.totalCents).toBe(250);
	});

	it('a sale with device tax records that tax', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 800 });
		const s = await recordSale(db, sale({ tax: { mode: 'added', rateBps: 500 } }));
		expect(s.taxRateBps).toBe(500);
		expect(s.taxCents).toBe(15);
	});

	it('a future occurredAt is clamped to the time it is recorded', async () => {
		const s = await recordSale(db, sale({ occurredAt: Date.now() + 3_600_000 }));
		expect(s.occurredAt).toBeLessThanOrEqual(s.createdAt);
	});

	it('a bad device price is a ValidationError', async () => {
		for (const bad of [-1, 1.5]) {
			await expect(
				recordSale(
					db,
					sale({
						lines: [
							{
								kind: 'product',
								productId: cookie,
								qty: 1,
								discount: null,
								listPriceCents: bad,
								taxable: true
							}
						]
					})
				)
			).rejects.toThrow(expect.objectContaining({ fields: { price: 'Enter a valid price' } }));
		}
	});

	it('a bad device tax is a ValidationError', async () => {
		for (const tax of [
			{ mode: 'x', rateBps: 100 },
			{ mode: 'added', rateBps: 10001 }
		]) {
			await expect(
				recordSale(db, sale({ tax: tax as unknown as SaleInput['tax'] }))
			).rejects.toThrow(expect.objectContaining({ fields: { tax: 'Check the tax' } }));
		}
	});

	it('a sale dated before a later count takes no stock and notes it', async () => {
		await recordCount(db, {
			productId: cookie,
			fresh: 5,
			frozen: 0,
			occurredAt: NOW,
			userId: null
		});
		const s = await recordSale(db, sale({ occurredAt: NOW - 3_600_000 }));
		const row = raw()
			.prepare('select * from product_movements where sale_line_id = ?')
			.get(s.lines[0].id);
		expect(row).toMatchObject({ fresh_delta: 0, frozen_delta: 0, note: 'Counted after this' });
		expect(stock(cookie)).toMatchObject({ f: 5, z: 0 });
	});

	it('a giveaway dated before a later count takes no stock', async () => {
		await recordCount(db, {
			productId: cookie,
			fresh: 5,
			frozen: 0,
			occurredAt: NOW,
			userId: null
		});
		await recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOW - 3_600_000,
			eventId: null,
			lines: [{ productId: cookie, qty: 2 }],
			userId: null
		});
		const row = raw().prepare('select * from product_movements where write_off_id = ?').get('g1:1');
		expect(row).toMatchObject({ fresh_delta: 0, frozen_delta: 0, note: 'Counted after this' });
		expect(stock(cookie).f).toBe(5);
	});

	it("giveawayIds lists a giveaway's write-offs", async () => {
		await recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOW,
			eventId: null,
			lines: [
				{ productId: cookie, qty: 1 },
				{ productId: cookie, qty: 1 }
			],
			userId: null
		});
		expect(await giveawayIds(db, 'g1')).toEqual(['g1:1', 'g1:2']);
		expect(await giveawayIds(db, 'nope')).toEqual([]);
	});
});
