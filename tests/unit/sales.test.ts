import type Database from 'better-sqlite3';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct, updateProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createEvent } from '../../src/lib/server/events/events';
import { archivePaymentType, listPaymentTypes } from '../../src/lib/server/selling/setup';
import {
	getSale,
	listSales,
	recordGiveaway,
	recordSale,
	setSaleEvent,
	todaySummary,
	voidSale,
	type SaleInput
} from '../../src/lib/server/selling/sales';

const NOW = Date.UTC(2026, 10, 27, 15);
let db: AppDb;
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

function addStock(productId: string, qty: number, cost: number, frozen = false) {
	addStockByHand(db, {
		productId,
		qty,
		unitCostCents: cost,
		frozen,
		occurredAt: NOW - 60_000,
		userId: null
	});
}

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true }).id;
	addStock(cookie, 10, 120);
	const pays = listPaymentTypes(db);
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
	it('records a sale with list price, charged amount and cost fixed on each line', () => {
		const s = recordSale(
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

		updateProduct(db, cookie, { name: 'Cookie', priceCents: 500, taxable: false, forSale: true });
		addStock(cookie, 10, 400);
		const again = getSale(db, s.id)!;
		expect(again.lines[0]).toMatchObject({
			listPriceCents: 300,
			chargedCents: 500,
			unitCostCents: 120
		});
		expect(again.totalCents).toBe(500);
	});

	it('marks cost incomplete when a product has no cost', () => {
		const bare = createProduct(db, {
			name: 'Bare',
			priceCents: 200,
			taxable: true,
			forSale: true
		}).id;
		const s = recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: bare, qty: 1, discount: null }] })
		);
		expect(s.costIncomplete).toBe(true);
		expect(s.lines[0].unitCostCents).toBeNull();
		expect(s.costCents).toBe(0);
	});

	it('records a sale once when the same id is posted twice', () => {
		const input = sale({ paymentTypeId: cash, cashReceivedCents: 500 });
		const first = recordSale(db, input);
		const second = recordSale(db, input);
		expect(second).toEqual(first);
		expect(listSales(db, { from: NOW - 1000, to: NOW + 1000 })).toHaveLength(1);
		expect(movements('sale')).toBe(1);
		expect(stock(cookie).f).toBe(9);
		expect(todaySummary(db, NOW)).toEqual({ count: 1, totalCents: 300 });
	});

	it('takes fresh first, then frozen, then goes below zero and flags a count', () => {
		const muffin = createProduct(db, {
			name: 'Muffin',
			priceCents: 400,
			taxable: true,
			forSale: true
		}).id;
		addStock(muffin, 3, 100);
		addStock(muffin, 2, 100, true);
		recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: muffin, qty: 2, discount: null }] })
		);
		expect(stock(muffin)).toEqual({ f: 1, z: 2, n: null });
		recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: muffin, qty: 4, discount: null }] })
		);
		expect(stock(muffin)).toEqual({ f: -1, z: 0, n: NOW });
	});

	it('uses the event tax rate', () => {
		updateSettings(db, { taxMode: 'added', taxRateBps: 700 });
		const fair = createEvent(db, { name: 'Fair', date: '2026-11-27', taxRateBps: 650 });
		const s = recordSale(db, sale({ eventId: fair.id }));
		expect(s).toMatchObject({ eventId: fair.id, taxRateBps: 650, taxCents: 20, totalCents: 320 });
		expect(s.lines[0].taxCents).toBe(20);
	});

	it('stores tax mode and rate so changing settings later leaves the sale alone', () => {
		updateSettings(db, { taxMode: 'added', taxRateBps: 700 });
		const s = recordSale(db, sale());
		expect(s).toMatchObject({ taxMode: 'added', taxRateBps: 700, taxCents: 21, totalCents: 321 });
		updateSettings(db, { taxMode: 'off', taxRateBps: 0 });
		expect(getSale(db, s.id)).toMatchObject({
			taxMode: 'added',
			taxRateBps: 700,
			taxCents: 21,
			totalCents: 321
		});
	});

	it('an Other line has no stock or cost', () => {
		const s = recordSale(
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

	it('voids only the undone sale', () => {
		const a = recordSale(db, sale());
		const b = recordSale(
			db,
			sale({ lines: [{ kind: 'product', productId: cookie, qty: 2, discount: null }] })
		);
		expect(stock(cookie).f).toBe(7);
		voidSale(db, a.id, 'Undone', NOW + 5);
		expect(getSale(db, a.id)).toMatchObject({ voidedAt: NOW + 5, voidReason: 'Undone' });
		expect(getSale(db, b.id)!.voidedAt).toBeNull();
		expect(stock(cookie).f).toBe(8);
		expect(movements('sale')).toBe(1);
		expect(todaySummary(db, NOW)).toEqual({ count: 1, totalCents: 600 });
		expect(listSales(db, { from: 0, to: NOW + 1 }).map((s) => s.id)).toEqual([b.id]);
		expect(() => voidSale(db, a.id, 'Undone', NOW + 6)).toThrow('This sale is already voided');
	});

	it('changes only the event tag', () => {
		const fair = createEvent(db, { name: 'Fair', date: '2026-11-27' });
		const s = recordSale(db, sale());
		setSaleEvent(db, s.id, fair.id);
		expect(getSale(db, s.id)).toMatchObject({ ...s, eventId: fair.id, lines: s.lines });
		expect(listSales(db, { from: 0, to: NOW + 1, eventId: fair.id })).toHaveLength(1);
		setSaleEvent(db, s.id, null);
		expect(getSale(db, s.id)!.eventId).toBeNull();
	});

	it('a giveaway records a write-off at cost with retail value and the event', () => {
		const fair = createEvent(db, { name: 'Fair', date: '2026-11-27' });
		const input = {
			id: 'g1',
			occurredAt: NOW,
			eventId: fair.id,
			lines: [{ productId: cookie, qty: 2 }],
			userId: null
		};
		const ids = recordGiveaway(db, input);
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
		expect(recordGiveaway(db, input)).toEqual(['g1:1']);
		expect(stock(cookie).f).toBe(8);
		expect(todaySummary(db, NOW)).toEqual({ count: 0, totalCents: 0 });
	});

	it('refuses cash received below the total', () => {
		expect(() => recordSale(db, sale({ paymentTypeId: cash, cashReceivedCents: 200 }))).toThrow(
			'That is less than the total'
		);
		const ok = recordSale(db, sale({ paymentTypeId: cash, cashReceivedCents: 500 }));
		expect(ok.cashReceivedCents).toBe(500);
		const other = recordSale(db, sale({ cashReceivedCents: 100 }));
		expect(other.cashReceivedCents).toBeNull();
	});

	it('refuses an empty sale, a bad quantity or amount, and an unknown or archived payment type', () => {
		expect(() => recordSale(db, sale({ lines: [] }))).toThrow('Add something to the sale');
		expect(() =>
			recordSale(
				db,
				sale({ lines: [{ kind: 'product', productId: cookie, qty: 1.5, discount: null }] })
			)
		).toThrow('Quantity must be a whole number of 1 or more');
		expect(() =>
			recordSale(
				db,
				sale({
					lines: [{ kind: 'other', description: '', amountCents: 0, taxable: true, discount: null }]
				})
			)
		).toThrow('Enter an amount');
		expect(() => recordSale(db, sale({ paymentTypeId: 'nope' }))).toThrow('Choose how they paid');
		archivePaymentType(db, card);
		expect(() => recordSale(db, sale())).toThrow('Choose how they paid');
		expect(stock(cookie).f).toBe(10);
	});
});
