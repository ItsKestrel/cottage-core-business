import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { prepKits, productMovements, products } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { listMovements, recordOpening } from '../../src/lib/server/inventory/ledger';
import { createProduct } from '../../src/lib/server/products/products';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { getKit, markPrepped } from '../../src/lib/server/kitchen/prep';
import {
	getBatch,
	lastMultiplier,
	listBatches,
	recordBatch,
	voidBatch
} from '../../src/lib/server/kitchen/batches';
import type { RecipeDraft, RecipeLineDraft } from '../../src/lib/recipe-draft';

const T = Date.UTC(2026, 10, 20);
const day = 86_400_000;
const OZ12 = 12 * 28.349523125;

let db: AppDb;
let flour: string;
let sugar: string;
let chips: string;
let bags: string;
let productId: string;
let recipeId: string;

const mass = (name: string) =>
	createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'g' }).id;
const open = (itemId: string, qtyBase: number, totalCents: number) =>
	recordOpening(db, {
		itemId,
		qtyBase,
		unitCostCents: totalCents / qtyBase,
		occurredAt: T - day,
		userId: null
	});

const ing = (itemId: string, amount: string, unit: string, container: string | null) =>
	({
		key: 'l' + Math.random(),
		kind: 'ingredient',
		itemId,
		amount,
		unit,
		container
	}) as RecipeLineDraft;
const pack = (itemId: string, amount: string, per: 'batch' | 'item') =>
	({
		key: 'p' + Math.random(),
		kind: 'packaging',
		itemId,
		amount,
		unit: 'each',
		per
	}) as RecipeLineDraft;
const extra = (description: string, cost: string, per: 'batch' | 'item') =>
	({ key: 'e' + Math.random(), kind: 'extra', description, cost, per }) as RecipeLineDraft;

const lines = () => [
	ing(flour, '500', 'g', 'c1'),
	ing(sugar, '200', 'g', 'c2'),
	ing(chips, '12', 'oz', null),
	pack(bags, '1', 'item'),
	extra('Oven gas', '0.50', 'batch')
];

const draft = (over: Partial<RecipeDraft> = {}): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '24',
	productId,
	method: '',
	notes: '',
	containers: [
		{ key: 'c1', name: 'Dry mix' },
		{ key: 'c2', name: 'Sugar' }
	],
	lines: lines(),
	...over
});

const flourAvg = 499 / 2267.96;
const sugarAvg = 320 / 1814.37;
const chipsAvg = 800 / 1000;
const bagAvg = 500 / 100;
const kitCost = 500 * flourAvg + 200 * sugarAvg;

const onHand = (id: string) => getItem(db, id)!.onHandBase;
const batchRows = (id: string) => listMovements(db, id).filter((m) => m.type === 'batch');
const stock = () =>
	db
		.select({ f: products.freshQty, z: products.frozenQty, a: products.avgCostCents })
		.from(products)
		.where(eq(products.id, productId))
		.get()!;

const bake = (over: Partial<Parameters<typeof recordBatch>[1]> = {}) =>
	recordBatch(db, {
		recipeId,
		batches: 1,
		kitIds: [],
		madeCount: 24,
		frozenCount: 0,
		occurredAt: T + day,
		userId: null,
		...over
	});
const prep = (batches = 1, combined = false) =>
	markPrepped(db, { recipeId, batches, combined, occurredAt: T, userId: null });

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

beforeEach(() => {
	db = openDb(':memory:');
	flour = mass('Flour');
	sugar = mass('Sugar');
	chips = mass('Chocolate chips');
	bags = createItem(db, {
		name: 'Bags',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	open(flour, 2267.96, 499);
	open(sugar, 1814.37, 320);
	open(chips, 1000, 800);
	open(bags, 100, 500);
	productId = createProduct(db, {
		name: 'Chocolate chip cookie',
		priceCents: 300,
		taxable: true,
		forSale: true
	}).id;
	recipeId = saveRecipe(db, draft());
});

describe('batches', () => {
	it('without a kit everything is deducted and the cost per item is fixed', () => {
		const id = bake({ madeCount: 24, frozenCount: 4 });
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(onHand(sugar)).toBeCloseTo(1814.37 - 200);
		expect(onHand(chips)).toBeCloseTo(1000 - 340.19, 1);
		expect(onHand(bags)).toBeCloseTo(100 - 24);
		const flourRow = batchRows(flour)[0];
		expect(flourRow.qtyBase).toBeCloseTo(-500);
		expect(flourRow.unitCostCents).toBeCloseTo(flourAvg);
		const batch = getBatch(db, id)!;
		const expected = 500 * flourAvg + 200 * sugarAvg + OZ12 * chipsAvg + 24 * bagAvg + 50;
		expect(batch.costCents).toBeCloseTo(expected, 6);
		expect(batch.perItemCents).toBeCloseTo(batch.costCents / 24, 9);
		expect(batch.costIncomplete).toBe(false);
		expect(batch.batches).toBe(1);
		expect(batch.expectedYield).toBe(24);
		expect(batch.recipeName).toBe('Cookies');
		expect(batch.product).toEqual({ id: productId, name: 'Chocolate chip cookie' });
		expect(batch.lines.map((l) => [l.kind, l.name])).toEqual([
			['ingredient', 'Flour'],
			['ingredient', 'Sugar'],
			['ingredient', 'Chocolate chips'],
			['packaging', 'Bags'],
			['extra', 'Oven gas']
		]);
		expect(batch.lines.find((l) => l.name === 'Chocolate chips')!.amountText).toBe('12 oz');
		expect(batch.lines.find((l) => l.name === 'Bags')!.amountText).toBe('24 each');
		expect(batch.warnings).toEqual([]);
		expect(stock().f).toBe(20);
		expect(stock().z).toBe(4);
		expect(stock().a).toBeCloseTo(batch.perItemCents!, 9);
	});

	it('using a kit deducts only during-baking lines and packaging and adds the kit cost', () => {
		const [kitId] = prep();
		const id = bake({ kitIds: [kitId] });
		expect(batchRows(flour)).toHaveLength(0);
		expect(batchRows(sugar)).toHaveLength(0);
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(batchRows(chips)).toHaveLength(1);
		expect(batchRows(bags)[0].qtyBase).toBeCloseTo(-24);
		const batch = getBatch(db, id)!;
		const kitLine = batch.lines.find((l) => l.kind === 'kit')!;
		expect(kitLine.prepKitId).toBe(kitId);
		expect(kitLine.name).toBe('Prep kit (1 batch)');
		expect(batch.usedKits).toBe(true);
		expect(kitLine.costCents).toBeCloseTo(kitCost, 6);
		expect(batch.kitIds).toEqual([kitId]);
		expect(batch.costCents).toBeCloseTo(kitCost + OZ12 * chipsAvg + 24 * bagAvg + 50, 6);
		const kit = getKit(db, kitId)!;
		expect(kit.status).toBe('used');
		expect(kit.usedByBatchId).toBe(id);
		expect(kit.closedAt).toBe(T + day);
	});

	it('kits set the batch multiplier', () => {
		const kits = prep(2);
		const id = bake({ kitIds: kits, batches: 7, madeCount: 48 });
		const batch = getBatch(db, id)!;
		expect(batch.batches).toBe(2);
		expect(batch.expectedYield).toBe(48);
		expect(batchRows(chips)[0].qtyBase).toBeCloseTo(-2 * OZ12);
		expect(batch.lines.find((l) => l.kind === 'extra')!.costCents).toBeCloseTo(100);
		expect(batch.lines.filter((l) => l.kind === 'kit')).toHaveLength(2);
		const combined = prep(3, true);
		const big = getBatch(db, bake({ kitIds: combined, madeCount: 72 }))!;
		expect(big.lines.find((l) => l.kind === 'kit')!.name).toBe('Prep kit (3 batches)');
		bake();
		expect(listBatches(db).map((b) => b.usedKits)).toEqual([false, true, true]);
	});

	it('a kit for another recipe or not waiting is refused', () => {
		const other = saveRecipe(db, draft({ name: 'Other', productId: '' }));
		const [otherKit] = markPrepped(db, {
			recipeId: other,
			batches: 1,
			combined: false,
			occurredAt: T,
			userId: null
		});
		expect(fieldsOf(() => bake({ kitIds: [otherKit] })).kit).toBe('This kit is no longer waiting');
		const [kit] = prep();
		bake({ kitIds: [kit] });
		expect(fieldsOf(() => bake({ kitIds: [kit] })).kit).toBe('This kit is no longer waiting');
		expect(listBatches(db)).toHaveLength(1);
		expect(batchRows(chips)).toHaveLength(1);
	});

	it('a voided kit is refused', () => {
		const [kit] = prep();
		db.update(prepKits).set({ voidedAt: T, voidReason: 'oops' }).where(eq(prepKits.id, kit)).run();
		expect(fieldsOf(() => bake({ kitIds: [kit] })).kit).toBe('This kit is no longer waiting');
		expect(listBatches(db, { includeVoided: true })).toHaveLength(0);
	});

	it('a kit prepped after the batch date is refused', () => {
		const [kit] = prep();
		expect(fieldsOf(() => bake({ kitIds: [kit], occurredAt: T - day })).occurredAt).toBe(
			"A prep kit can't be newer than the batch"
		);
		expect(getKit(db, kit)!.status).toBe('waiting');
		expect(listBatches(db, { includeVoided: true })).toHaveLength(0);
		// The same moment as the prep is fine, kept just after it.
		const id = bake({ kitIds: [kit], occurredAt: T });
		expect(getBatch(db, id)!.occurredAt).toBe(T + 1);
	});

	it('a batch on the kit day but earlier than the kit time is kept just after the kit', () => {
		const h = 3_600_000;
		// Kit at 15:00, batch backdated to that day (noon).
		const [kit] = markPrepped(db, {
			recipeId,
			batches: 1,
			combined: false,
			occurredAt: T + 15 * h,
			userId: null
		});
		const [later] = markPrepped(db, {
			recipeId,
			batches: 1,
			combined: false,
			occurredAt: T + 15 * h,
			userId: null
		});
		const id = bake({ kitIds: [kit], occurredAt: T + 12 * h });
		const batch = getBatch(db, id)!;
		expect(batch.occurredAt).toBe(T + 15 * h + 1);
		expect(getKit(db, kit)!.closedAt).toBe(T + 15 * h + 1);
		expect(batchRows(chips)[0].occurredAt).toBe(T + 15 * h + 1);
		expect(db.select().from(productMovements).all()[0].occurredAt).toBe(T + 15 * h + 1);
		// The day before the kit is refused.
		expect(fieldsOf(() => bake({ kitIds: [later], occurredAt: T - 12 * h })).occurredAt).toBe(
			"A prep kit can't be newer than the batch"
		);
	});

	it('per-item packaging and extras follow the made count', () => {
		saveRecipe(
			db,
			draft({
				lines: [
					ing(flour, '500', 'g', 'c1'),
					pack(bags, '1', 'item'),
					pack(bags, '2', 'batch'),
					extra('Label', '0.10', 'item'),
					extra('Oven gas', '0.50', 'batch')
				]
			}),
			recipeId
		);
		const id = bake({ batches: 2, madeCount: 40 });
		const bagQty = batchRows(bags).map((m) => m.qtyBase);
		expect(bagQty.sort((a, b) => a - b)).toEqual([-40, -4]);
		const batch = getBatch(db, id)!;
		const extras = batch.lines.filter((l) => l.kind === 'extra').map((l) => l.costCents);
		expect(extras[0]).toBeCloseTo(400);
		expect(extras[1]).toBeCloseTo(100);
		expect(batch.costCents).toBeCloseTo(1000 * flourAvg + 44 * bagAvg + 500, 6);
	});

	it('made 0 saves with no stock and no per-item cost', () => {
		const id = bake({ madeCount: 0 });
		const batch = getBatch(db, id)!;
		expect(batch.perItemCents).toBeNull();
		expect(batch.costCents).toBeCloseTo(500 * flourAvg + 200 * sugarAvg + OZ12 * chipsAvg + 50, 6);
		expect(batchRows(bags)).toHaveLength(0);
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(db.select().from(productMovements).all()).toHaveLength(0);
		expect(stock()).toEqual({ f: 0, z: 0, a: 0 });
	});

	it('frozen more than made is refused; 2.5 made is refused', () => {
		expect(fieldsOf(() => bake({ madeCount: 4, frozenCount: 5 })).frozenCount).toBe(
			"Frozen can't be more than made"
		);
		expect(fieldsOf(() => bake({ madeCount: 2.5 })).madeCount).toBe(
			'Made must be a whole number of 0 or more'
		);
		expect(fieldsOf(() => bake({ madeCount: -1 })).madeCount).toBeTruthy();
		const wholeFrozen = 'Frozen must be a whole number of 0 or more';
		expect(fieldsOf(() => bake({ frozenCount: 1.5 })).frozenCount).toBe(wholeFrozen);
		expect(fieldsOf(() => bake({ frozenCount: -1 })).frozenCount).toBe(wholeFrozen);
		expect(fieldsOf(() => bake({ frozenCount: NaN })).frozenCount).toBe(wholeFrozen);
		expect(fieldsOf(() => bake({ batches: 0 })).batches).toBeTruthy();
		expect(fieldsOf(() => bake({ batches: 101 })).batches).toBeTruthy();
		expect(listBatches(db, { includeVoided: true })).toHaveLength(0);
		expect(batchRows(flour)).toHaveLength(0);
	});

	it('voiding a batch restores its deductions, removes its stock and puts kits back', () => {
		const [kitId] = prep();
		const id = bake({ kitIds: [kitId], madeCount: 24, frozenCount: 4 });
		expect(fieldsOf(() => voidBatch(db, id, '  ', T + 2 * day)).reason).toBe('Enter a reason');
		voidBatch(db, id, 'Wrong recipe', T + 2 * day);
		expect(onHand(chips)).toBeCloseTo(1000);
		expect(onHand(bags)).toBeCloseTo(100);
		// The kit's own prep deduction stands: the kit is waiting again.
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(stock()).toEqual({ f: 0, z: 0, a: 0 });
		const kit = db.select().from(prepKits).where(eq(prepKits.id, kitId)).get()!;
		expect(kit.status).toBe('waiting');
		expect(kit.usedByBatchId).toBeNull();
		expect(kit.closedAt).toBeNull();
		const batch = getBatch(db, id)!;
		expect(batch.voided).toBe(true);
		expect(batch.voidReason).toBe('Wrong recipe');
		expect(listBatches(db)).toHaveLength(0);
		expect(listBatches(db, { includeVoided: true })).toHaveLength(1);
		// The kit can be used again.
		expect(() => bake({ kitIds: [kitId] })).not.toThrow();
	});

	it('a line with no conversion is skipped and marks the batch cost incomplete', () => {
		saveRecipe(
			db,
			draft({ lines: [ing(flour, '2', 'cup', null), ing(sugar, '200', 'g', null)] }),
			recipeId
		);
		const id = bake();
		const batch = getBatch(db, id)!;
		expect(batch.costIncomplete).toBe(true);
		expect(batch.costCents).toBeCloseTo(200 * sugarAvg, 6);
		const line = batch.lines[0];
		expect(line.qtyBase).toBeNull();
		expect(line.costCents).toBe(0);
		expect(batch.warnings[0]).toMatch(/^Flour: Add how much 1 cup weighs/);
		expect(batchRows(flour)).toHaveLength(0);
		expect(onHand(sugar)).toBeCloseTo(1814.37 - 200);
	});

	it('a line with no cost yet or an incomplete kit marks the batch cost incomplete', () => {
		const free = mass('Salt');
		saveRecipe(db, draft({ lines: [ing(free, '5', 'g', null)] }), recipeId);
		const batch = getBatch(db, bake())!;
		expect(batch.costIncomplete).toBe(true);
		expect(batch.warnings).toEqual(['Salt: no cost yet']);
		expect(onHand(free)).toBeCloseTo(-5);

		saveRecipe(db, draft({ lines: [ing(free, '5', 'g', 'c1')] }), recipeId);
		const [kitId] = prep();
		const withKit = getBatch(db, bake({ kitIds: [kitId] }))!;
		expect(withKit.costIncomplete).toBe(true);
	});

	it('lastMultiplier is the newest batch multiplier, default 1', () => {
		expect(lastMultiplier(db, recipeId)).toBe(1);
		bake({ batches: 3, occurredAt: T + day });
		const newest = bake({ batches: 2, occurredAt: T + 2 * day });
		expect(lastMultiplier(db, recipeId)).toBe(2);
		expect(listBatches(db).map((b) => b.batches)).toEqual([2, 3]);
		expect(listBatches(db, { recipeId: 'nope' })).toHaveLength(0);
		voidBatch(db, newest, 'oops', T + 3 * day);
		expect(lastMultiplier(db, recipeId)).toBe(3);
	});

	it('a recipe without a product records the batch but adds no stock', () => {
		saveRecipe(db, draft({ productId: '' }), recipeId);
		const id = bake({ frozenCount: 2 });
		const batch = getBatch(db, id)!;
		expect(batch.product).toBeNull();
		expect(batch.perItemCents).toBeCloseTo(batch.costCents / 24, 9);
		expect(db.select().from(productMovements).all()).toHaveLength(0);
	});

	it('a batch can drive stock below zero', () => {
		expect(() => bake({ batches: 10, madeCount: 240 })).not.toThrow();
		expect(onHand(flour)).toBeLessThan(0);
		expect(onHand(bags)).toBeCloseTo(-140);
	});
});
