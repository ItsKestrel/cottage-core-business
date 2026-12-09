import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { products } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { updateSettings } from '../../src/lib/core/settings';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { archiveEvent, createEvent } from '../../src/lib/core/events/events';
import {
	copyLastTime,
	lastSameName,
	menuLines,
	menuProductIds,
	setMenuQty,
	soldByProduct
} from '../../src/lib/core/events/menu';
import { openTestDb } from './helpers/db';

let db: CoreDb;
let card: string;
const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

const prod = async (name: string, forSale = true) =>
	await createProduct(db, { name, priceCents: 500, taxable: false, forSale });
const ev = async (name: string, date: string) => await createEvent(db, { name, date });
async function sell(eventId: string, date: string, lines: { productId?: string; qty: number }[]) {
	return await recordSale(db, {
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
	it('adds at the end, updates, and deletes on 0', async () => {
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		const b = await prod('B');
		await setMenuQty(db, e.id, a.id, 12);
		await setMenuQty(db, e.id, b.id, 5);
		expect((await menuLines(db, e.id)).map((l) => [l.name, l.qty, l.position])).toEqual([
			['A', 12, 1],
			['B', 5, 2]
		]);
		await setMenuQty(db, e.id, a.id, 20);
		expect((await menuLines(db, e.id))[0]).toMatchObject({ name: 'A', qty: 20 });
		await setMenuQty(db, e.id, a.id, 0);
		expect((await menuLines(db, e.id)).map((l) => l.name)).toEqual(['B']);
	});

	it('refuses bad amounts', async () => {
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		await setMenuQty(db, e.id, a.id, 7);
		for (const bad of [-1, 1.5, 10000, NaN]) {
			try {
				await setMenuQty(db, e.id, a.id, bad);
				expect.unreachable();
			} catch (err) {
				expect(err).toBeInstanceOf(ValidationError);
				expect((err as ValidationError).fields.qty).toBe('Enter 0 to 9999');
			}
		}
		expect((await menuLines(db, e.id))[0].qty).toBe(7);
	});

	it('refuses adding an archived or not-for-sale product, but updates an existing line', async () => {
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		const b = await prod('B');
		const c = await prod('C', false);
		await setMenuQty(db, e.id, a.id, 3);
		await archiveProduct(db, a.id);
		await archiveProduct(db, b.id);
		for (const id of [b.id, c.id])
			await expect(setMenuQty(db, e.id, id, 1)).rejects.toThrow(ValidationError);
		try {
			await setMenuQty(db, e.id, b.id, 1);
		} catch (err) {
			expect((err as ValidationError).fields.product).toBe('Product not found');
		}
		await setMenuQty(db, e.id, a.id, 9);
		expect((await menuLines(db, e.id))[0]).toMatchObject({ qty: 9, archived: true });
	});
});

describe('lastSameName', () => {
	it('matches trimmed, case-insensitive names on earlier dates only', async () => {
		const old = await ev(' Market ', '2026-11-07');
		await archiveEvent(db, old.id);
		const prev = await ev('market', '2026-11-14');
		const target = await ev('Market', '2026-11-21');
		await ev('Market', '2026-11-21');
		await ev('Other', '2026-11-18');
		expect((await lastSameName(db, target.id, { withSales: false }))?.id).toBe(prev.id);
		const a = await prod('A');
		await sell(old.id, '2026-11-07', [{ productId: a.id, qty: 1 }]);
		expect(await lastSameName(db, target.id, { withSales: true })).toBeNull();
	});
});

describe('soldByProduct', () => {
	it('leaves out voided sales and Other lines', async () => {
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		const b = await prod('B');
		await sell(e.id, '2026-11-21', [{ productId: a.id, qty: 2 }, { qty: 1 }]);
		await sell(e.id, '2026-11-21', [{ productId: a.id, qty: 3 }]);
		const v = await sell(e.id, '2026-11-21', [{ productId: b.id, qty: 4 }]);
		await voidSale(db, v.id, 'oops', Date.now());
		expect([...(await soldByProduct(db, e.id))]).toEqual([[a.id, 5]]);
	});
});

describe('copyLastTime', () => {
	it('sets sold counts, adds missing products, keeps unsold lines', async () => {
		const last = await ev('Market', '2026-11-14');
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		const b = await prod('B');
		const c = await prod('C');
		await sell(last.id, '2026-11-14', [
			{ productId: a.id, qty: 31 },
			{ productId: b.id, qty: 10 }
		]);
		await setMenuQty(db, e.id, a.id, 12);
		await setMenuQty(db, e.id, c.id, 8);
		expect(await copyLastTime(db, e.id)).toEqual({ added: 1, updated: 1 });
		expect((await menuLines(db, e.id)).map((l) => [l.name, l.qty])).toEqual([
			['A', 31],
			['C', 8],
			['B', 10]
		]);
	});

	it('does nothing with no earlier event', async () => {
		const e = await ev('Market', '2026-11-21');
		expect(await copyLastTime(db, e.id)).toEqual({ added: 0, updated: 0 });
	});
});

describe('menuProductIds', () => {
	it('skips not-for-sale and archived products', async () => {
		const e = await ev('Market', '2026-11-21');
		const a = await prod('A');
		const b = await prod('B');
		const c = await prod('C');
		await setMenuQty(db, e.id, a.id, 1);
		await setMenuQty(db, e.id, b.id, 1);
		await setMenuQty(db, e.id, c.id, 1);
		await archiveProduct(db, b.id);
		await db.update(products).set({ forSale: false }).where(eq(products.id, c.id)).run();
		expect(await menuProductIds(db, e.id)).toEqual([a.id]);
	});
});
