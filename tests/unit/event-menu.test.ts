import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { products } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { updateSettings } from '../../src/lib/server/settings';
import { archiveProduct, createProduct } from '../../src/lib/server/products/products';
import { recordSale, voidSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { archiveEvent, createEvent } from '../../src/lib/server/events/events';
import {
	copyLastTime,
	lastSameName,
	menuLines,
	menuProductIds,
	setMenuQty,
	soldByProduct
} from '../../src/lib/server/events/menu';

let db: AppDb;
let card: string;
const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});

const prod = (name: string, forSale = true) =>
	createProduct(db, { name, priceCents: 500, taxable: false, forSale });
const ev = (name: string, date: string) => createEvent(db, { name, date });
function sell(eventId: string, date: string, lines: { productId?: string; qty: number }[]) {
	return recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON(date),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: lines.map((l) =>
			l.productId
				? { kind: 'product' as const, productId: l.productId, qty: l.qty, discount: null }
				: {
						kind: 'other' as const,
						description: 'Tip jar',
						amountCents: 100,
						qty: l.qty,
						taxable: false,
						discount: null
					}
		),
		userId: null
	});
}

describe('setMenuQty', () => {
	it('adds at the end, updates, and deletes on 0', () => {
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		const b = prod('B');
		setMenuQty(db, e.id, a.id, 12);
		setMenuQty(db, e.id, b.id, 5);
		expect(menuLines(db, e.id).map((l) => [l.name, l.qty, l.position])).toEqual([
			['A', 12, 1],
			['B', 5, 2]
		]);
		setMenuQty(db, e.id, a.id, 20);
		expect(menuLines(db, e.id)[0]).toMatchObject({ name: 'A', qty: 20 });
		setMenuQty(db, e.id, a.id, 0);
		expect(menuLines(db, e.id).map((l) => l.name)).toEqual(['B']);
	});

	it('refuses bad amounts', () => {
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		setMenuQty(db, e.id, a.id, 7);
		for (const bad of [-1, 1.5, 10000, NaN]) {
			try {
				setMenuQty(db, e.id, a.id, bad);
				expect.unreachable();
			} catch (err) {
				expect(err).toBeInstanceOf(ValidationError);
				expect((err as ValidationError).fields.qty).toBe('Enter 0 to 9999');
			}
		}
		expect(menuLines(db, e.id)[0].qty).toBe(7);
	});

	it('refuses adding an archived or not-for-sale product, but updates an existing line', () => {
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		const b = prod('B');
		const c = prod('C', false);
		setMenuQty(db, e.id, a.id, 3);
		archiveProduct(db, a.id);
		archiveProduct(db, b.id);
		for (const id of [b.id, c.id])
			expect(() => setMenuQty(db, e.id, id, 1)).toThrow(ValidationError);
		try {
			setMenuQty(db, e.id, b.id, 1);
		} catch (err) {
			expect((err as ValidationError).fields.product).toBe('Product not found');
		}
		setMenuQty(db, e.id, a.id, 9);
		expect(menuLines(db, e.id)[0]).toMatchObject({ qty: 9, archived: true });
	});
});

describe('lastSameName', () => {
	it('matches trimmed, case-insensitive names on earlier dates only', () => {
		const old = ev(' Market ', '2026-11-07');
		archiveEvent(db, old.id);
		const prev = ev('market', '2026-11-14');
		const target = ev('Market', '2026-11-21');
		ev('Market', '2026-11-21');
		ev('Other', '2026-11-18');
		expect(lastSameName(db, target.id, { withSales: false })?.id).toBe(prev.id);
		const a = prod('A');
		sell(old.id, '2026-11-07', [{ productId: a.id, qty: 1 }]);
		expect(lastSameName(db, target.id, { withSales: true })).toBeNull();
	});
});

describe('soldByProduct', () => {
	it('leaves out voided sales and Other lines', () => {
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		const b = prod('B');
		sell(e.id, '2026-11-21', [{ productId: a.id, qty: 2 }, { qty: 1 }]);
		sell(e.id, '2026-11-21', [{ productId: a.id, qty: 3 }]);
		const v = sell(e.id, '2026-11-21', [{ productId: b.id, qty: 4 }]);
		voidSale(db, v.id, 'oops', Date.now());
		expect([...soldByProduct(db, e.id)]).toEqual([[a.id, 5]]);
	});
});

describe('copyLastTime', () => {
	it('sets sold counts, adds missing products, keeps unsold lines', () => {
		const last = ev('Market', '2026-11-14');
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		const b = prod('B');
		const c = prod('C');
		sell(last.id, '2026-11-14', [
			{ productId: a.id, qty: 31 },
			{ productId: b.id, qty: 10 }
		]);
		setMenuQty(db, e.id, a.id, 12);
		setMenuQty(db, e.id, c.id, 8);
		expect(copyLastTime(db, e.id)).toEqual({ added: 1, updated: 1 });
		expect(menuLines(db, e.id).map((l) => [l.name, l.qty])).toEqual([
			['A', 31],
			['C', 8],
			['B', 10]
		]);
	});

	it('does nothing with no earlier event', () => {
		const e = ev('Market', '2026-11-21');
		expect(copyLastTime(db, e.id)).toEqual({ added: 0, updated: 0 });
	});
});

describe('menuProductIds', () => {
	it('skips not-for-sale and archived products', () => {
		const e = ev('Market', '2026-11-21');
		const a = prod('A');
		const b = prod('B');
		const c = prod('C');
		setMenuQty(db, e.id, a.id, 1);
		setMenuQty(db, e.id, b.id, 1);
		setMenuQty(db, e.id, c.id, 1);
		archiveProduct(db, b.id);
		db.update(products).set({ forSale: false }).where(eq(products.id, c.id)).run();
		expect(menuProductIds(db, e.id)).toEqual([a.id]);
	});
});
