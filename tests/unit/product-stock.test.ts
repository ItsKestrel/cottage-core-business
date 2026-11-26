import { openDb, type AppDb } from '../../src/lib/server/db';
import { batches } from '../../src/lib/server/db/schema';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createProduct } from '../../src/lib/server/products/products';
import { ValidationError } from '../../src/lib/server/errors';
import {
	addStockByHand,
	freeze,
	listProductMovements,
	recordBatchStock,
	replayProduct,
	thaw,
	voidProductMovement,
	voidProductMovementsForBatch,
	type ProductEntry
} from '../../src/lib/server/products/stock';

import type Database from 'better-sqlite3';

let db: AppDb;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
let pid: string;
beforeEach(() => {
	db = openDb(':memory:');
	pid = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true }).id;
});

const columns = () =>
	raw().prepare('select fresh_qty f, frozen_qty z, avg_cost_cents a from products').get();

const entry = (n: number, over: Partial<ProductEntry>): ProductEntry => ({
	id: 'e' + n,
	type: 'batch',
	freshDelta: 0,
	frozenDelta: 0,
	unitCostCents: null,
	occurredAt: n,
	createdAt: n,
	...over
});

/** A real batches row for batch_id to point at. */
function batchRow(id: string): string {
	const recipeId = saveRecipe(db, {
		name: 'Recipe ' + id,
		yieldCount: '10',
		productId: '',
		method: '',
		notes: '',
		containers: [],
		lines: [{ key: 'x', kind: 'extra', description: 'Gas', cost: '0.10', per: 'batch' }]
	});
	db.insert(batches)
		.values({
			id,
			recipeId,
			recipeName: 'Recipe ' + id,
			productId: pid,
			batches: 1,
			expectedYield: 10,
			madeCount: 10,
			frozenCount: 0,
			costCents: 0,
			perItemCents: 0,
			costIncomplete: false,
			occurredAt: 1,
			createdAt: 1,
			createdBy: null
		})
		.run();
	return id;
}

const byHand = (over: Record<string, unknown> = {}) =>
	addStockByHand(db, {
		productId: pid,
		qty: 10,
		unitCostCents: 50,
		frozen: false,
		occurredAt: 1,
		userId: null,
		...over
	});

describe('product stock', () => {
	it('batch rows add stock and set the average from the last N', () => {
		const batches = [20, 30, 40, 50].map((c, i) => entry(i, { freshDelta: 10, unitCostCents: c }));
		expect(replayProduct(batches, 3)).toEqual({ fresh: 40, frozen: 0, avgCostCents: 40 });
		const ids = [20, 30, 40, 50].map((_, i) => batchRow('b' + i));
		[20, 30, 40, 50].forEach((c, i) =>
			recordBatchStock(db, {
				productId: pid,
				batchId: ids[i],
				fresh: 10,
				frozen: 0,
				unitCostCents: c,
				occurredAt: 1000 + i,
				userId: null
			})
		);
		expect(columns()).toEqual({ f: 40, z: 0, a: 40 });
		voidProductMovementsForBatch(db, 'b3', 'oops', 5000);
		expect(columns()).toEqual({ f: 30, z: 0, a: 30 });
		expect(listProductMovements(db, pid)).toHaveLength(3);
	});

	it('a batch row refuses a negative cost and fractional counts', () => {
		const b = batchRow('b0');
		const row = (over: Record<string, unknown>) => () =>
			recordBatchStock(db, {
				productId: pid,
				batchId: b,
				fresh: 1,
				frozen: 0,
				unitCostCents: 10,
				occurredAt: 1,
				userId: null,
				...over
			});
		expect(row({ unitCostCents: -1 })).toThrow('Cost must be 0 or more');
		expect(row({ fresh: 1.5 })).toThrow(ValidationError);
		expect(row({ unitCostCents: null })).not.toThrow();
	});

	it('freeze and thaw move stock and can go negative', () => {
		freeze(db, { productId: pid, qty: 3, occurredAt: 1, userId: null });
		expect(columns()).toMatchObject({ f: -3, z: 3 });
		thaw(db, { productId: pid, qty: 5, occurredAt: 2, userId: null });
		expect(columns()).toMatchObject({ f: 2, z: -2 });
		expect(() => freeze(db, { productId: pid, qty: 0, occurredAt: 3, userId: null })).toThrow(
			ValidationError
		);
		expect(() => thaw(db, { productId: pid, qty: 1.5, occurredAt: 3, userId: null })).toThrow(
			ValidationError
		);
	});

	it('freeze/thaw do not change the average', () => {
		byHand();
		freeze(db, { productId: pid, qty: 4, occurredAt: 2, userId: null });
		thaw(db, { productId: pid, qty: 1, occurredAt: 3, userId: null });
		expect(columns()).toEqual({ f: 7, z: 3, a: 50 });
	});

	it('addStockByHand refuses 0, 1.5 and a negative cost', () => {
		expect(() => byHand({ qty: 0 })).toThrow(ValidationError);
		expect(() => byHand({ qty: 1.5 })).toThrow('Quantity must be a whole number of 1 or more');
		expect(() => byHand({ unitCostCents: -1 })).toThrow('Cost must be 0 or more');
		expect(listProductMovements(db, pid)).toHaveLength(0);
	});

	it('a frozen opening goes to frozen', () => {
		byHand({ qty: 6, frozen: true });
		expect(columns()).toEqual({ f: 0, z: 6, a: 50 });
	});

	it('a mistaken hand-added row, freeze or thaw is voided with a reason', () => {
		byHand({ unitCostCents: 50 });
		byHand({ qty: 5, unitCostCents: 200, occurredAt: 2 });
		expect(columns()).toEqual({ f: 15, z: 0, a: 125 });
		freeze(db, { productId: pid, qty: 4, occurredAt: 3, userId: null });
		thaw(db, { productId: pid, qty: 1, occurredAt: 4, userId: null });
		const [thawRow, freezeRow, typo] = listProductMovements(db, pid);
		expect(() => voidProductMovement(db, typo.id, ' ', 10)).toThrow('Enter a reason');
		voidProductMovement(db, typo.id, 'Typed 5 for 50', 10);
		// The average and counts are back to before the typo.
		expect(columns()).toEqual({ f: 7, z: 3, a: 50 });
		voidProductMovement(db, freezeRow.id, 'Not frozen', 11);
		voidProductMovement(db, thawRow.id, 'Not thawed', 12);
		expect(columns()).toEqual({ f: 10, z: 0, a: 50 });
		expect(listProductMovements(db, pid)).toHaveLength(1);
		const stored = raw()
			.prepare('select voided_at v, void_reason r from product_movements where id = ?')
			.get(typo.id);
		expect(stored).toEqual({ v: 10, r: 'Typed 5 for 50' });
		// Voiding again is a no-op; another product's id is not found.
		voidProductMovement(db, typo.id, 'again', 13);
		const other = createProduct(db, { name: 'Bar', priceCents: 1, taxable: false, forSale: true });
		expect(() => voidProductMovement(db, thawRow.id, 'x', 14, { productId: other.id })).toThrow(
			'Entry not found'
		);
	});

	it('a batch row is voided through its batch', () => {
		recordBatchStock(db, {
			productId: pid,
			batchId: batchRow('b0'),
			fresh: 10,
			frozen: 0,
			unitCostCents: 20,
			occurredAt: 1,
			userId: null
		});
		const [row] = listProductMovements(db, pid);
		let field: string | undefined;
		try {
			voidProductMovement(db, row.id, 'oops', 2);
		} catch (e) {
			field = (e as ValidationError).fields.movement;
		}
		expect(field).toBe('This came from a batch - void the batch instead');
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
});
