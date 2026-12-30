import type { CoreDb } from '../../src/lib/core/db/types';
import { packs } from '../../src/lib/core/db/schema';
import { createProduct } from '../../src/lib/core/products/products';
import { ValidationError } from '../../src/lib/core/errors';
import {
	addStockByHand,
	freeze,
	listProductMovements,
	productAvgAt,
	recordCount,
	recordPackStock,
	recordSaleStock,
	replayProduct,
	takeStockAt,
	thaw,
	voidProductMovement,
	voidProductMovementsForPack,
	type ProductEntry
} from '../../src/lib/core/products/stock';

import type Database from 'better-sqlite3';
import { openTestDb } from './helpers/db';
import { mapSeq } from '../../src/lib/core/async';

let db: CoreDb;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
let pid: string;
beforeEach(async () => {
	db = await openTestDb();
	pid = (await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true }))
		.id;
});

const columns = () =>
	raw().prepare('select fresh_qty f, frozen_qty z, avg_cost_cents a from products').get();

const entry = (n: number, over: Partial<ProductEntry>): ProductEntry => ({
	id: 'e' + n,
	type: 'pack',
	freshDelta: 0,
	frozenDelta: 0,
	unitCostCents: null,
	occurredAt: n,
	createdAt: n,
	...over
});

/** A real packs row for pack_id to point at. */
async function packRow(id: string): Promise<string> {
	await db
		.insert(packs)
		.values({
			id,
			productId: pid,
			productName: 'Cookie',
			packs: 10,
			location: 'fresh',
			costCents: 0,
			perPackCents: 0,
			costIncomplete: false,
			occurredAt: 1,
			createdAt: 1,
			createdBy: null
		})
		.run();
	return id;
}

const byHand = async (over: Record<string, unknown> = {}) =>
	await addStockByHand(db, {
		productId: pid,
		qty: 10,
		unitCostCents: 50,
		frozen: false,
		occurredAt: 1,
		userId: null,
		...over
	});

describe('product stock', () => {
	it('pack rows add stock and set the average from the last N', async () => {
		const rows = [20, 30, 40, 50].map((c, i) => entry(i, { freshDelta: 10, unitCostCents: c }));
		expect(replayProduct(rows, 3)).toEqual({ fresh: 40, frozen: 0, avgCostCents: 40 });
		const ids = await mapSeq([20, 30, 40, 50], async (_, i) => await packRow('b' + i));
		for (const [i, c] of [20, 30, 40, 50].entries())
			await recordPackStock(db, {
				productId: pid,
				packId: ids[i],
				fresh: 10,
				frozen: 0,
				unitCostCents: c,
				occurredAt: 1000 + i,
				userId: null
			});
		expect(columns()).toEqual({ f: 40, z: 0, a: 40 });
		await voidProductMovementsForPack(db, 'b3', 'oops', 5000);
		expect(columns()).toEqual({ f: 30, z: 0, a: 30 });
		expect(await listProductMovements(db, pid)).toHaveLength(3);
	});

	it('a pack row refuses a negative cost and fractional counts', async () => {
		const b = await packRow('b0');
		const row = (over: Record<string, unknown>) => () =>
			recordPackStock(db, {
				productId: pid,
				packId: b,
				fresh: 1,
				frozen: 0,
				unitCostCents: 10,
				occurredAt: 1,
				userId: null,
				...over
			});
		await expect(row({ unitCostCents: -1 })()).rejects.toThrow('Cost must be 0 or more');
		await expect(row({ fresh: 1.5 })()).rejects.toThrow(ValidationError);
		await row({ unitCostCents: null })();
	});

	it('freeze and thaw move stock and can go negative', async () => {
		await freeze(db, { productId: pid, qty: 3, occurredAt: 1, userId: null });
		expect(columns()).toMatchObject({ f: -3, z: 3 });
		await thaw(db, { productId: pid, qty: 5, occurredAt: 2, userId: null });
		expect(columns()).toMatchObject({ f: 2, z: -2 });
		await expect(
			freeze(db, { productId: pid, qty: 0, occurredAt: 3, userId: null })
		).rejects.toThrow(ValidationError);
		await expect(
			thaw(db, { productId: pid, qty: 1.5, occurredAt: 3, userId: null })
		).rejects.toThrow(ValidationError);
	});

	it('freeze/thaw do not change the average', async () => {
		await byHand();
		await freeze(db, { productId: pid, qty: 4, occurredAt: 2, userId: null });
		await thaw(db, { productId: pid, qty: 1, occurredAt: 3, userId: null });
		expect(columns()).toEqual({ f: 7, z: 3, a: 50 });
	});

	it('addStockByHand refuses 0, 1.5 and a negative cost', async () => {
		await expect(byHand({ qty: 0 })).rejects.toThrow(ValidationError);
		await expect(byHand({ qty: 1.5 })).rejects.toThrow(
			'Quantity must be a whole number of 1 or more'
		);
		await expect(byHand({ unitCostCents: -1 })).rejects.toThrow('Cost must be 0 or more');
		expect(await listProductMovements(db, pid)).toHaveLength(0);
	});

	it('a frozen opening goes to frozen', async () => {
		await byHand({ qty: 6, frozen: true });
		expect(columns()).toEqual({ f: 0, z: 6, a: 50 });
	});

	it('a mistaken hand-added row, freeze or thaw is voided with a reason', async () => {
		await byHand({ unitCostCents: 50 });
		await byHand({ qty: 5, unitCostCents: 200, occurredAt: 2 });
		expect(columns()).toEqual({ f: 15, z: 0, a: 125 });
		await freeze(db, { productId: pid, qty: 4, occurredAt: 3, userId: null });
		await thaw(db, { productId: pid, qty: 1, occurredAt: 4, userId: null });
		const [thawRow, freezeRow, typo] = await listProductMovements(db, pid);
		await expect(voidProductMovement(db, typo.id, ' ', 10)).rejects.toThrow('Enter a reason');
		await voidProductMovement(db, typo.id, 'Typed 5 for 50', 10);
		// The average and counts are back to before the typo.
		expect(columns()).toEqual({ f: 7, z: 3, a: 50 });
		await voidProductMovement(db, freezeRow.id, 'Not frozen', 11);
		await voidProductMovement(db, thawRow.id, 'Not thawed', 12);
		expect(columns()).toEqual({ f: 10, z: 0, a: 50 });
		expect(await listProductMovements(db, pid)).toHaveLength(1);
		const stored = raw()
			.prepare('select voided_at v, void_reason r from product_movements where id = ?')
			.get(typo.id);
		expect(stored).toEqual({ v: 10, r: 'Typed 5 for 50' });
		// Voiding again is a no-op; another product's id is not found.
		await voidProductMovement(db, typo.id, 'again', 13);
		const other = await createProduct(db, {
			name: 'Bar',
			priceCents: 1,
			taxable: false,
			forSale: true
		});
		await expect(
			voidProductMovement(db, thawRow.id, 'x', 14, { productId: other.id })
		).rejects.toThrow('Entry not found');
	});

	it('a pack row is voided through its pack', async () => {
		await recordPackStock(db, {
			productId: pid,
			packId: await packRow('b0'),
			fresh: 10,
			frozen: 0,
			unitCostCents: 20,
			occurredAt: 1,
			userId: null
		});
		const [row] = await listProductMovements(db, pid);
		let field: string | undefined;
		try {
			await voidProductMovement(db, row.id, 'oops', 2);
		} catch (e) {
			field = (e as ValidationError).fields.movement;
		}
		expect(field).toBe('This came from a pack - void the pack instead');
		expect(columns()).toEqual({ f: 10, z: 0, a: 20 });
	});

	it('replay orders by date then creation and ignores a zero-delta cost', () => {
		const r = replayProduct(
			[
				entry(2, { freshDelta: 5, unitCostCents: 10 }),
				entry(1, { type: 'opening', freshDelta: 5, unitCostCents: 30 }),
				entry(3, { type: 'freeze', freshDelta: -2, frozenDelta: 2 })
			],
			1
		);
		expect(r).toEqual({ fresh: 8, frozen: 2, avgCostCents: 10 });
	});
	it('purchase rows count toward the average; sale and write-off rows do not', () => {
		const r = replayProduct(
			[
				entry(1, { type: 'purchase', freshDelta: 4, unitCostCents: 100 }),
				entry(2, { type: 'opening', freshDelta: 2, unitCostCents: 200 }),
				entry(3, { type: 'sale', freshDelta: -1, unitCostCents: 999 }),
				entry(4, { type: 'write_off', freshDelta: -1, unitCostCents: 999 })
			],
			3
		);
		expect(r).toEqual({ fresh: 4, frozen: 0, avgCostCents: 150 });
	});

	it('a count sets fresh and frozen to what was counted and leaves the average alone', async () => {
		await addStockByHand(db, {
			productId: pid,
			qty: 5,
			unitCostCents: 40,
			frozen: false,
			occurredAt: 1000,
			userId: null
		});
		await freeze(db, { productId: pid, qty: 8, occurredAt: 2000, userId: null });
		raw().prepare('update products set needs_count_at = 5').run();
		expect(columns()).toEqual({ f: -3, z: 8, a: 40 });
		await recordCount(db, { productId: pid, fresh: 2, frozen: 6, occurredAt: 3000, userId: null });
		expect(columns()).toEqual({ f: 2, z: 6, a: 40 });
		const row = (await listProductMovements(db, pid))[0];
		expect(row).toMatchObject({
			type: 'count',
			freshDelta: 5,
			frozenDelta: -2,
			unitCostCents: null
		});
		expect(await productAvgAt(db, pid, 4000)).toBe(40);
		expect(raw().prepare('select needs_count_at n from products').get()).toEqual({ n: null });
		// A count row is never a cost row, even with a cost on it.
		expect(
			replayProduct([entry(1, { type: 'count', freshDelta: 3, unitCostCents: 999 })], 3)
		).toEqual({ fresh: 3, frozen: 0, avgCostCents: 0 });
		await expect(
			recordCount(db, { productId: pid, fresh: -1, frozen: 1.5, occurredAt: 1, userId: null })
		).rejects.toThrow(ValidationError);
	});

	it('productAvgAt replays to a date', async () => {
		await addStockByHand(db, {
			productId: pid,
			qty: 5,
			unitCostCents: 100,
			frozen: false,
			occurredAt: 1000,
			userId: null
		});
		await addStockByHand(db, {
			productId: pid,
			qty: 5,
			unitCostCents: 300,
			frozen: false,
			occurredAt: 3000,
			userId: null
		});
		expect(await productAvgAt(db, pid, 500)).toBe(0);
		expect(await productAvgAt(db, pid, 2000)).toBe(100);
		expect(await productAvgAt(db, pid, 3000)).toBe(200);
		expect(columns()).toMatchObject({ f: 10, a: 200 });
	});
});

describe('takeStockAt', () => {
	it('takes stock normally, but nothing when a live count is dated later', async () => {
		await addStockByHand(db, {
			productId: pid,
			qty: 5,
			unitCostCents: 100,
			frozen: false,
			occurredAt: 1000,
			userId: null
		});
		expect(await takeStockAt(db, pid, 2, 2000)).toMatchObject({ freshDelta: -2, note: null });
		await recordCount(db, { productId: pid, fresh: 3, frozen: 0, occurredAt: 3000, userId: null });
		expect(await takeStockAt(db, pid, 2, 2000)).toEqual({
			freshDelta: 0,
			frozenDelta: 0,
			note: 'Counted after this'
		});
		expect((await takeStockAt(db, pid, 2, 3000)).note).toBeNull();
	});
});

describe('a count entered out of order', () => {
	const EIGHT = 8 * 3_600_000;
	const TEN = 10 * 3_600_000;
	const NOON = 12 * 3_600_000;
	const TWO = 14 * 3_600_000;
	const fresh = () => (columns() as { f: number }).f;
	const add = (qty: number, occurredAt: number) =>
		addStockByHand(db, {
			productId: pid,
			qty,
			unitCostCents: 100,
			frozen: false,
			occurredAt,
			userId: null
		});
	const count = (n: number, occurredAt: number) =>
		recordCount(db, { productId: pid, fresh: n, frozen: 0, occurredAt, userId: null });
	const sell = async (qty: number, occurredAt: number) =>
		await recordSaleStock(db, {
			productId: pid,
			freshDelta: -qty,
			frozenDelta: 0,
			unitCostCents: null,
			saleLineId: 'line',
			occurredAt,
			userId: null
		});
	const pack = async (qty: number, occurredAt: number) => {
		await recordPackStock(db, {
			productId: pid,
			packId: await packRow('late-pack'),
			fresh: qty,
			frozen: 0,
			unitCostCents: 100,
			occurredAt,
			userId: null
		});
	};

	it('a late count leaves later sales standing', async () => {
		await add(12, EIGHT);
		await sell(3, TWO);
		await count(12, TEN);
		expect(fresh()).toBe(9);
	});

	it("a pack entered late, dated before a count, doesn't add to it", async () => {
		await count(12, TWO);
		await pack(12, TEN);
		expect(fresh()).toBe(12);
		// The count's row now shows no difference, so the history and reports still add up.
		expect((await listProductMovements(db, pid))[0]).toMatchObject({
			type: 'count',
			freshDelta: 0
		});
	});

	it('the later of two counts holds, in either order of entry', async () => {
		await count(5, NOON);
		await count(8, TEN);
		expect(fresh()).toBe(5);
		await count(4, TWO);
		expect(fresh()).toBe(4);
	});

	it('a count equal to the stock still holds later', async () => {
		await count(0, TWO);
		await pack(12, TEN);
		expect(fresh()).toBe(0);
	});

	it('voiding a count brings back what came before it', async () => {
		await add(10, EIGHT);
		await count(4, NOON);
		await sell(1, TWO);
		const row = (await listProductMovements(db, pid)).find((m) => m.type === 'count')!;
		await voidProductMovement(db, row.id, 'Wrong', TWO);
		expect(fresh()).toBe(9);
	});

	it('a count saved before counts kept their amount keeps its difference', async () => {
		await add(10, EIGHT);
		await count(4, NOON);
		raw().prepare('update product_movements set counted_fresh = null, counted_frozen = null').run();
		await add(2, TEN);
		expect(fresh()).toBe(6);
	});

	it('an old count leaves stock that ran short since still needing a count', async () => {
		await sell(3, TWO);
		raw().prepare('update products set needs_count_at = 5').run();
		await count(1, TEN);
		expect(fresh()).toBe(-2);
		expect(raw().prepare('select needs_count_at n from products').get()).toEqual({ n: 5 });
	});
});
