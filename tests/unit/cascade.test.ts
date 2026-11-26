import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	productMovements,
	products,
	stockMovements,
	writeOffs
} from '../../src/lib/server/db/schema';
import { recordExpense, voidExpense } from '../../src/lib/server/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/server/inventory/items';
import {
	listMovements,
	overrideAverageCost,
	recordOpening,
	recordPurchase,
	voidMovement,
	voidPurchases
} from '../../src/lib/server/inventory/ledger';
import { createProduct } from '../../src/lib/server/products/products';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import {
	getKit,
	markPrepped,
	returnKit,
	tossKit,
	undoKitClose
} from '../../src/lib/server/kitchen/prep';
import { getBatch, recordBatch, voidBatch } from '../../src/lib/server/kitchen/batches';
import { cascadeCosts } from '../../src/lib/server/kitchen/cascade';
import { cascadeMessage } from '../../src/lib/cascade-message';
import type { RecipeDraft, RecipeLineDraft } from '../../src/lib/recipe-draft';

// Noon UTC on day 1..n, so expense dates (YYYY-MM-DD, local noon) line up.
const D = (n: number) => Date.UTC(2026, 10, n, 12);
const ymd = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;

let db: AppDb;
let dir: string;
let flour: string;
let sugar: string;
let productId: string;
let recipeId: string;

const ing = (itemId: string, amount: string, container: string | null) =>
	({
		key: 'l' + Math.random(),
		kind: 'ingredient',
		itemId,
		amount,
		unit: 'g',
		container
	}) as RecipeLineDraft;

const draft = (): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '24',
	productId,
	method: '',
	notes: '',
	containers: [{ key: 'c1', name: 'Dry mix' }],
	// 500 g in the kit, 100 g added while baking.
	lines: [ing(flour, '500', 'c1'), ing(flour, '100', null)]
});

const prep = (at = D(3)) =>
	markPrepped(db, { recipeId, batches: 1, combined: false, occurredAt: at, userId: null })[0];
const bake = (kitIds: string[], at = D(4)) =>
	recordBatch(db, {
		recipeId,
		batches: 1,
		kitIds,
		madeCount: 24,
		frozenCount: 0,
		occurredAt: at,
		userId: null
	});
let lineN = 0;
const purchase = (itemId: string, at: number, centsPerGram: number, grams = 1000) =>
	recordPurchase(db, {
		itemId,
		qtyBase: grams,
		totalCents: centsPerGram * grams,
		occurredAt: at,
		userId: null,
		expenseLineId: `line-${++lineN}`
	});
const productAvg = () =>
	db.select({ a: products.avgCostCents }).from(products).where(eq(products.id, productId)).get()!.a;
const flourLine = (kitId: string) => getKit(db, kitId)!.containers[0].lines[0];

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'cascade-'));
	flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	sugar = createItem(db, {
		name: 'Sugar',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flour,
		qtyBase: 10_000,
		unitCostCents: 0.2,
		occurredAt: D(1),
		userId: null
	});
	productId = createProduct(db, {
		name: 'Cookie',
		priceCents: 300,
		taxable: true,
		forSale: true
	}).id;
	recipeId = saveRecipe(db, draft());
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('cost cascade', () => {
	it('a backdated purchase changes later kits and batches and the product average', () => {
		const kitId = prep();
		const batchId = bake([kitId]);
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
		const before = getBatch(db, batchId)!;
		expect(before.costCents).toBeCloseTo(120, 9);
		expect(before.perItemCents).toBeCloseTo(5, 9);
		expect(productAvg()).toBeCloseTo(5, 9);

		const m = purchase(flour, D(2), 0.6);
		expect(m.cascade).toEqual({ kits: 1, batches: 1 });

		expect(flourLine(kitId).unitCostCents).toBeCloseTo(0.4, 9);
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(200, 9);
		const prepRow = listMovements(db, flour).find((r) => r.type === 'prep')!;
		expect(prepRow.unitCostCents).toBeCloseTo(0.4, 9);
		const after = getBatch(db, batchId)!;
		expect(after.lines.find((l) => l.kind === 'kit')!.costCents).toBeCloseTo(200, 9);
		expect(after.costCents).toBeCloseTo(240, 9);
		expect(after.perItemCents).toBeCloseTo(10, 9);
		expect(productAvg()).toBeCloseTo(10, 9);
	});

	it('a purchase dated after a kit does not change it', () => {
		const kitId = prep();
		bake([kitId]);
		expect(purchase(flour, D(5), 0.6).cascade).toEqual({ kits: 0, batches: 0 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
		expect(productAvg()).toBeCloseTo(5, 9);
	});

	it('voiding the purchase puts costs back', () => {
		const kitId = prep();
		const batchId = bake([kitId]);
		const m = purchase(flour, D(2), 0.6);
		expect(voidPurchases(db, [m.expenseLineId!], 'Wrong price', D(6))).toEqual({
			kits: 1,
			batches: 1
		});
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
		expect(getBatch(db, batchId)!.perItemCents).toBeCloseTo(5, 9);
		expect(productAvg()).toBeCloseTo(5, 9);
	});

	it("a returned kit's return movement follows the corrected kit cost", () => {
		const kitId = prep();
		returnKit(db, kitId, { occurredAt: D(3), userId: null });
		expect(purchase(flour, D(2), 0.6).cascade).toEqual({ kits: 1, batches: 0 });
		const ret = listMovements(db, flour).find((r) => r.type === 'kit_return')!;
		expect(ret.unitCostCents).toBeCloseTo(0.4, 9);
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(200, 9);
	});

	it("a tossed kit's write-off follows the corrected kit cost", () => {
		const kitId = prep();
		tossKit(db, kitId, { occurredAt: D(3), userId: null, reason: 'Dropped' });
		purchase(flour, D(2), 0.6);
		const w = db.select().from(writeOffs).where(eq(writeOffs.prepKitId, kitId)).get()!;
		expect(w.costCents).toBeCloseTo(200, 9);
	});

	it('a kit waiting again after an undone return or toss is still re-costed', () => {
		const returned = prep();
		const tossed = prep();
		returnKit(db, returned, { occurredAt: D(3), userId: null });
		tossKit(db, tossed, { occurredAt: D(3), userId: null, reason: '' });
		undoKitClose(db, returned, 'Mistake', D(3));
		undoKitClose(db, tossed, 'Mistake', D(3));
		expect(purchase(flour, D(2), 0.6).cascade).toEqual({ kits: 2, batches: 0 });
		for (const id of [returned, tossed]) expect(getKit(db, id)!.costCents).toBeCloseTo(200, 9);
		// The voided write-off keeps the cost it had when it was voided.
		const w = db.select().from(writeOffs).where(eq(writeOffs.prepKitId, tossed)).get()!;
		expect(w.costCents).toBeCloseTo(100, 9);
	});

	it('batch cost uses the corrected average for its own during-baking lines', () => {
		const batchId = bake([]);
		expect(getBatch(db, batchId)!.costCents).toBeCloseTo(120, 9);
		expect(purchase(flour, D(2), 0.6).cascade).toEqual({ kits: 0, batches: 1 });
		const b = getBatch(db, batchId)!;
		expect(b.costCents).toBeCloseTo(240, 9);
		expect(b.lines.every((l) => Math.abs((l.unitCostCents ?? 0) - 0.4) < 1e-9)).toBe(true);
		const rows = listMovements(db, flour).filter((r) => r.type === 'batch');
		expect(rows).toHaveLength(2);
		for (const r of rows) expect(r.unitCostCents).toBeCloseTo(0.4, 9);
	});

	it('a backdated purchase clears cost incomplete and counts it', () => {
		recipeId = saveRecipe(db, {
			...draft(),
			name: 'Sweet',
			productId: createProduct(db, {
				name: 'Sweet',
				priceCents: 100,
				taxable: false,
				forSale: true
			}).id,
			lines: [ing(sugar, '100', 'c1')]
		});
		const kitId = prep();
		const batchId = bake([kitId]);
		expect(getKit(db, kitId)!.costIncomplete).toBe(true);
		expect(getBatch(db, batchId)!.costIncomplete).toBe(true);
		expect(purchase(sugar, D(2), 0.5).cascade).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costIncomplete).toBe(false);
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(50, 9);
		const b = getBatch(db, batchId)!;
		expect(b.costIncomplete).toBe(false);
		expect(b.perItemCents).toBeCloseTo(50 / 24, 9);
	});

	it('voided kits and batches are left alone', () => {
		const kitId = prep();
		const batchId = bake([kitId]);
		voidBatch(db, batchId, 'Oops', D(5));
		expect(purchase(flour, D(2), 0.6).cascade).toEqual({ kits: 1, batches: 0 });
		expect(getBatch(db, batchId)!.costCents).toBeCloseTo(120, 9);
	});

	it('openings, overrides and their voids cascade too', () => {
		const kitId = prep();
		bake([kitId]);
		const o = overrideAverageCost(db, {
			itemId: flour,
			unitCostCents: 1,
			occurredAt: D(2),
			userId: null
		});
		expect(o.cascade).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(500 * 0.6, 9);
		expect(voidMovement(db, o.id, 'Wrong', D(6))).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
		const op = recordOpening(db, {
			itemId: flour,
			qtyBase: 100,
			unitCostCents: 0.8,
			occurredAt: D(2),
			userId: null
		});
		expect(op.cascade).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(250, 9);
		expect(voidMovement(db, op.id, 'Wrong', D(6))).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
	});

	it('nothing dated before the purchase changes', () => {
		const early = prep(D(1) + 1000);
		const kitId = prep();
		expect(purchase(flour, D(2), 0.6).cascade).toEqual({ kits: 1, batches: 0 });
		expect(getKit(db, early)!.costCents).toBeCloseTo(100, 9);
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(200, 9);
	});

	it('a batch that made 0 keeps no cost per item and adds no product stock', () => {
		const kitId = prep();
		const batchId = recordBatch(db, {
			recipeId,
			batches: 1,
			kitIds: [kitId],
			madeCount: 0,
			frozenCount: 0,
			occurredAt: D(4),
			userId: null
		});
		expect(getBatch(db, batchId)!.perItemCents).toBeNull();
		const m = purchase(flour, D(2), 0.6);
		expect(m.cascade).toEqual({ kits: 1, batches: 1 });
		const after = getBatch(db, batchId)!;
		expect(after.costCents).toBeCloseTo(240, 9);
		expect(after.perItemCents).toBeNull();
		expect(db.select().from(productMovements).all()).toHaveLength(0);
		expect(productAvg()).toBe(0);
	});

	it('cascadeCosts with no later records changes nothing', () => {
		expect(cascadeCosts(db, [flour], D(1))).toEqual({ kits: 0, batches: 0 });
		expect(cascadeCosts(db, [], D(1))).toEqual({ kits: 0, batches: 0 });
	});
});

describe('expenses report the cascade', () => {
	const opts = () => ({ timeZone: 'UTC', receiptsDir: dir, now: D(10) });
	let pkg: string;
	beforeEach(() => {
		pkg = addPackage(db, flour, { size: 1000, unit: 'g' }).id;
	});
	const buy = (
		spentOn: string,
		priceEachCents: number,
		replaces?: { id: string; reason: string }
	) =>
		recordExpense(
			db,
			{
				spentOn,
				amountCents: priceEachCents,
				categoryId: null,
				payee: 'Store',
				lines: [{ kind: 'stock', itemId: flour, packageId: pkg, count: 1, priceEachCents }],
				userId: null,
				replaces
			},
			opts()
		);

	it('a backdated expense, its correction and its void say what changed', () => {
		const kitId = prep();
		bake([kitId]);
		const first = buy(ymd(2), 600);
		expect(first.cascade).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(200, 9);

		// Correcting only the payee re-records the same price: nothing changes.
		const same = buy(ymd(2), 600, { id: first.id, reason: 'Typo' });
		expect(same.cascade).toEqual({ kits: 0, batches: 0 });

		const fixed = buy(ymd(2), 1000, { id: same.id, reason: 'Wrong price' });
		expect(fixed.cascade).toEqual({ kits: 1, batches: 1 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(500 * 0.6, 9);

		expect(voidExpense(db, fixed.id, 'Not ours', D(10))).toEqual({
			cascade: { kits: 1, batches: 1 }
		});
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
		expect(
			db.select().from(stockMovements).where(eq(stockMovements.type, 'purchase')).all()
		).toHaveLength(3);
	});

	it('an expense with two different items re-costs a kit using both once', () => {
		saveRecipe(
			db,
			{
				...draft(),
				lines: [ing(flour, '500', 'c1'), ing(sugar, '200', 'c1'), ing(flour, '100', null)]
			},
			recipeId
		);
		const kitId = prep();
		const batchId = bake([kitId]);
		expect(getKit(db, kitId)!.costIncomplete).toBe(true);
		const sugarPkg = addPackage(db, sugar, { size: 1000, unit: 'g' }).id;
		const r = recordExpense(
			db,
			{
				spentOn: ymd(2),
				amountCents: 900,
				categoryId: null,
				payee: 'Store',
				lines: [
					{ kind: 'stock', itemId: flour, packageId: pkg, count: 1, priceEachCents: 600 },
					{ kind: 'stock', itemId: sugar, packageId: sugarPkg, count: 1, priceEachCents: 300 }
				],
				userId: null
			},
			opts()
		);
		expect(r.cascade).toEqual({ kits: 1, batches: 1 });
		const kit = getKit(db, kitId)!;
		// Flour averages 0.2 and 0.6; sugar is 0.3 from this expense alone.
		expect(kit.costCents).toBeCloseTo(500 * 0.4 + 200 * 0.3, 9);
		expect(kit.costIncomplete).toBe(false);
		const batch = getBatch(db, batchId)!;
		expect(batch.costCents).toBeCloseTo(260 + 100 * 0.4, 9);
		expect(batch.perItemCents).toBeCloseTo(300 / 24, 9);
		expect(productAvg()).toBeCloseTo(300 / 24, 9);
	});

	it('moving the date of a purchase past the kit puts its cost back', () => {
		const kitId = prep();
		const first = buy(ymd(2), 600);
		const moved = buy(ymd(8), 600, { id: first.id, reason: 'Wrong day' });
		expect(moved.cascade).toEqual({ kits: 1, batches: 0 });
		expect(getKit(db, kitId)!.costCents).toBeCloseTo(100, 9);
	});
});

describe('cascadeMessage', () => {
	it('says how many changed, with singular and plural', () => {
		expect(cascadeMessage({ kits: 0, batches: 0 })).toBeNull();
		expect(cascadeMessage({ kits: 1, batches: 1 })).toBe(
			'This changed costs for 1 prep kit and 1 batch'
		);
		expect(cascadeMessage({ kits: 2, batches: 0 })).toBe(
			'This changed costs for 2 prep kits and 0 batches'
		);
		expect(cascadeMessage({ kits: 0, batches: 3 })).toBe(
			'This changed costs for 0 prep kits and 3 batches'
		);
		expect(cascadeMessage(undefined)).toBeNull();
	});
});
