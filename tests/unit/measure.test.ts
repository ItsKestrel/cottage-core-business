import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	expenseLines,
	itemMeasureChanges,
	items,
	makeSessionLines,
	makeSessions,
	packLines,
	packages,
	packs,
	stockMovements
} from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import {
	addPackage,
	createItem,
	getItem,
	updateItem,
	type ItemInput
} from '../../src/lib/core/inventory/items';
import {
	avgCostAt,
	overrideAverageCost,
	recomputeItem,
	recordCount,
	recordDerivedMovement,
	recordOpening,
	recordPurchase
} from '../../src/lib/core/inventory/ledger';
import {
	canChangeMeasure,
	changeMeasure,
	latestUnconvertedChange,
	measureFactor,
	measurePreview,
	unitForRowAt
} from '../../src/lib/core/inventory/measure';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { saveRecipe, getRecipe } from '../../src/lib/core/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { createProduct } from '../../src/lib/core/products/products';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);
const SWITCHED = 'Milk was switched to weight on Nov 20, 2026. Use a later date.';

let db: AppDb;

const milkInput: ItemInput = {
	name: 'Milk',
	kind: 'ingredient',
	dimension: 'volume',
	displayUnit: 'ml',
	minimum: 100
};

const item = (id: string) => db.select().from(items).where(eq(items.id, id)).get()!;
const movements = (id: string) =>
	db.select().from(stockMovements).where(eq(stockMovements.itemId, id)).all();
const changes = (id: string) =>
	db.select().from(itemMeasureChanges).where(eq(itemMeasureChanges.itemId, id)).all();

async function milkWithOpening(): Promise<string> {
	const id = (await createItem(db, milkInput)).id;
	await recordOpening(db, {
		itemId: id,
		qtyBase: 500,
		unitCostCents: 2,
		occurredAt: T0 - 10 * DAY,
		userId: null
	});
	return id;
}

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('expected a ValidationError');
}

beforeEach(() => {
	db = openDb(':memory:');
});

describe('measureFactor', () => {
	const f = { gramsPerMl: 0.88, gramsPerEach: 50 };
	it('converts all six directions through grams', () => {
		expect(measureFactor('volume', 'mass', f)).toBeCloseTo(0.88, 12);
		expect(measureFactor('mass', 'volume', f)).toBeCloseTo(1 / 0.88, 12);
		expect(measureFactor('count', 'mass', f)).toBeCloseTo(50, 12);
		expect(measureFactor('mass', 'count', f)).toBeCloseTo(1 / 50, 12);
		expect(measureFactor('count', 'volume', f)).toBeCloseTo(50 / 0.88, 12);
		expect(measureFactor('volume', 'count', f)).toBeCloseTo(0.88 / 50, 12);
	});
	it('is null when a needed weight is missing or not greater than 0', () => {
		expect(measureFactor('volume', 'mass', { gramsPerMl: null, gramsPerEach: 50 })).toBeNull();
		expect(measureFactor('mass', 'volume', { gramsPerMl: 0, gramsPerEach: 50 })).toBeNull();
		expect(measureFactor('count', 'mass', { gramsPerMl: 1, gramsPerEach: null })).toBeNull();
		expect(measureFactor('mass', 'count', { gramsPerMl: 1, gramsPerEach: -2 })).toBeNull();
		expect(measureFactor('count', 'volume', { gramsPerMl: null, gramsPerEach: 50 })).toBeNull();
		expect(measureFactor('volume', 'count', { gramsPerMl: 1, gramsPerEach: null })).toBeNull();
		expect(measureFactor('batch', 'mass', f)).toBeNull();
		expect(measureFactor('mass', 'batch', f)).toBeNull();
	});
});

describe('changeMeasure', () => {
	it('converts volume to weight with every amount and the stock value unchanged', async () => {
		const milk = await milkWithOpening();
		const pkg = await addPackage(db, milk, { size: 250, unit: 'ml' });
		// A purchase through an expense: 250 ml for $7.50, 3 cents a ml.
		await recordExpense(
			db,
			{
				spentOn: '',
				amountCents: 750,
				categoryId: null,
				payee: 'Dairy',
				lines: [{ kind: 'stock', itemId: milk, packageId: pkg.id, count: 1, priceEachCents: 750 }],
				userId: null
			},
			{ timeZone: 'UTC', now: T0 - 5 * DAY, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) }
		);
		// A make session using 25 ml.
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Custard',
				yieldCount: '4',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cup' })],
				lines: [ingDraft(milk, { amount: '25', unit: 'ml', stage: 'bake' })]
			})
		);
		const bake = (await getRecipe(db, recipeId))!.stages.find((s) => s.name === 'Bake')!;
		await saveSession(db, {
			recipeId,
			stopStageId: bake.id,
			from: { kind: 'scratch', batches: 1 },
			count: 4,
			location: 'pantry',
			links: {},
			occurredAt: T0 - 2 * DAY,
			userId: null
		} as SaveInput);
		// A pack line using 25 ml, written as packing writes it.
		const productId = (await createProduct(db, {
			name: 'Custard cup',
			priceCents: 500,
			taxable: false,
			forSale: true
		})).id;
		const packId = crypto.randomUUID();
		db.insert(packs)
			.values({
				id: packId,
				productId,
				productName: 'Custard cup',
				packs: 1,
				location: 'fresh',
				costCents: 0,
				costIncomplete: false,
				occurredAt: T0 - DAY,
				createdAt: Date.now()
			})
			.run();
		const packUnit = await avgCostAt(db, milk, T0 - DAY);
		const packLineId = crypto.randomUUID();
		db.insert(packLines)
			.values({
				id: packLineId,
				packId,
				position: 0,
				kind: 'packaging',
				itemId: milk,
				itemName: 'Milk',
				qty: 25,
				unit: 'ml',
				qtyBase: 25,
				unitCostCents: packUnit,
				costCents: 25 * packUnit
			})
			.run();
		await recordDerivedMovement(db, {
			itemId: milk,
			type: 'pack',
			qtyBase: -25,
			unitCostCents: packUnit,
			occurredAt: T0 - DAY,
			createdBy: null,
			packLineId
		});

		const before = item(milk);
		expect(before.onHandBase).toBeCloseTo(700, 9);
		expect(before.avgCostCentsPerBase).toBeCloseTo(2.5, 9);
		const rowsBefore = new Map(movements(milk).map((r) => [r.id, r]));
		const lineOf = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
		const expBefore = lineOf(
			db.select().from(expenseLines).where(eq(expenseLines.itemId, milk)).all()
		);
		const makeBefore = lineOf(
			db.select().from(makeSessionLines).where(eq(makeSessionLines.itemId, milk)).all()
		);
		const packBefore = lineOf(db.select().from(packLines).where(eq(packLines.itemId, milk)).all());
		expect(expBefore.size).toBe(1);
		expect(makeBefore.size).toBe(1);
		expect(packBefore.size).toBe(1);

		const r = await changeMeasure(db, milk, { dimension: 'mass', gramsPerMl: 0.88 }, 'u1', T0);
		expect(r).toEqual({ converted: true, packagesNeedingSize: 0 });

		const after = item(milk);
		expect(after.onHandBase).toBeCloseTo(700 * 0.88, 9);
		expect(after.avgCostCentsPerBase).toBeCloseTo(before.avgCostCentsPerBase / 0.88, 9);
		expect(after.minimumBase).toBeCloseTo(88, 9);
		expect(after.dimension).toBe('mass');
		expect(after.displayUnit).toBe('g');
		expect(after.gramsPerMl).toBe(0.88);
		expect(after.needsCountAt).toBeNull();
		expect(db.select().from(packages).where(eq(packages.id, pkg.id)).get()!.sizeBase).toBeCloseTo(
			220,
			9
		);

		const rowsAfter = movements(milk);
		expect(rowsAfter).toHaveLength(rowsBefore.size);
		for (const row of rowsAfter) {
			const old = rowsBefore.get(row.id)!;
			expect(row.qtyBase).toBeCloseTo(old.qtyBase * 0.88, 9);
			if (old.countedBase === null) expect(row.countedBase).toBeNull();
			else expect(row.countedBase).toBeCloseTo(old.countedBase * 0.88, 9);
			if (old.unitCostCents === null) expect(row.unitCostCents).toBeNull();
			else expect(row.unitCostCents).toBeCloseTo(old.unitCostCents / 0.88, 9);
		}
		for (const l of db.select().from(expenseLines).where(eq(expenseLines.itemId, milk)).all())
			expect(l.qtyBase).toBeCloseTo(expBefore.get(l.id)!.qtyBase! * 0.88, 9);
		const lineChecks = [
			[
				db.select().from(makeSessionLines).where(eq(makeSessionLines.itemId, milk)).all(),
				makeBefore
			],
			[db.select().from(packLines).where(eq(packLines.itemId, milk)).all(), packBefore]
		] as const;
		for (const [rows, olds] of lineChecks)
			for (const l of rows) {
				const old = olds.get(l.id)!;
				expect(l.qtyBase).toBeCloseTo(old.qtyBase! * 0.88, 9);
				expect(l.unitCostCents).toBeCloseTo(old.unitCostCents! / 0.88, 9);
				expect(l.costCents).toBeCloseTo(old.costCents!, 9);
			}

		const state = await recomputeItem(db, milk);
		expect(Math.abs(state.onHandBase - after.onHandBase)).toBeLessThan(1e-6);
		expect(Math.abs(state.avgCostCentsPerBase - after.avgCostCentsPerBase)).toBeLessThan(1e-6);
		expect(
			Math.abs(
				state.onHandBase * state.avgCostCentsPerBase -
					before.onHandBase * before.avgCostCentsPerBase
			)
		).toBeLessThan(1e-6);

		const c = changes(milk);
		expect(c).toHaveLength(1);
		expect(c[0]).toMatchObject({
			at: T0,
			fromDimension: 'volume',
			fromDisplayUnit: 'ml',
			toDimension: 'mass',
			factor: 0.88,
			createdBy: 'u1'
		});
		expect(latestUnconvertedChange(db, milk)).toBeNull();
		// Converted rows read in today's unit.
		expect(unitForRowAt(db, milk, T0 - 10 * DAY)).toEqual({ dimension: 'mass', displayUnit: 'g' });
	});

	it('switch without a factor zeroes stock, starts the cost over and flags a recount', async () => {
		const milk = await milkWithOpening();
		await addPackage(db, milk, { size: 250, unit: 'ml' });
		await addPackage(db, milk, { size: 1, unit: 'l' });
		const avgBefore = item(milk).avgCostCentsPerBase;
		expect(avgBefore).toBe(2);
		const rowsBefore = movements(milk);

		const r = await changeMeasure(db, milk, { dimension: 'mass' }, null, T0);
		expect(r).toEqual({ converted: false, packagesNeedingSize: 2 });

		const c = changes(milk);
		expect(c).toHaveLength(1);
		expect(c[0].factor).toBeNull();
		expect(c[0].at).toBe(T0);
		const after = item(milk);
		expect(after.onHandBase).toBe(0);
		expect(after.avgCostCentsPerBase).toBe(0);
		const state = await recomputeItem(db, milk);
		expect(state.onHandBase).toBe(0);
		expect(state.avgCostCentsPerBase).toBe(0);
		expect(after.needsCountAt).toBe(T0);
		expect(after.minimumBase).toBeNull();
		expect(after.dimension).toBe('mass');
		expect(after.displayUnit).toBe('g');
		const pk = db.select().from(packages).where(eq(packages.itemId, milk)).all();
		expect(pk.every((p) => p.needsSize)).toBe(true);
		// Sizes stay as recorded; they need entering again.
		expect(pk.map((p) => p.sizeBase).sort((a, b) => a - b)).toEqual([250, 1000]);

		const rowsAfter = movements(milk);
		for (const old of rowsBefore) expect(rowsAfter.find((x) => x.id === old.id)).toEqual(old);
		const zero = rowsAfter.find((x) => !rowsBefore.some((o) => o.id === x.id))!;
		expect(zero).toMatchObject({
			type: 'adjustment',
			qtyBase: 0,
			countedBase: 0,
			occurredAt: T0,
			note: 'Measure changed to weight; recount needed'
		});

		expect(avgCostAt(db, milk, T0 - DAY)).toBe(avgBefore);
		expect(latestUnconvertedChange(db, milk)).toEqual({ at: T0, toDimension: 'mass' });
		expect(latestUnconvertedChange(db, milk, T0 - 1)).toBeNull();
		expect(unitForRowAt(db, milk, T0 - 10 * DAY)).toEqual({
			dimension: 'volume',
			displayUnit: 'ml'
		});
		expect(unitForRowAt(db, milk, T0)).toEqual({ dimension: 'mass', displayUnit: 'g' });

		await recordPurchase(db, {
			itemId: milk,
			qtyBase: 100,
			totalCents: 300,
			occurredAt: T0 + DAY,
			userId: null,
			expenseLineId: 'x1'
		});
		expect(item(milk).avgCostCentsPerBase).toBeCloseTo(3, 12);
		expect(item(milk).onHandBase).toBeCloseTo(100, 12);
		expect(avgCostAt(db, milk, T0 + DAY)).toBeCloseTo(3, 12);
	});

	it('recordCount clears needsCountAt', async () => {
		const milk = await milkWithOpening();
		await changeMeasure(db, milk, { dimension: 'mass' }, null, T0);
		expect(item(milk).needsCountAt).toBe(T0);
		// A count that matches (0) still clears it, with no row written.
		const r = await recordCount(db, {
			occurredAt: T0 + 1,
			userId: null,
			counts: [{ itemId: milk, actualBase: 0, reason: '' }]
		});
		expect(r.adjusted).toBe(0);
		expect(item(milk).needsCountAt).toBeNull();

		const sugar = (await createItem(db, { ...milkInput, name: 'Sugar' })).id;
		await recordOpening(db, {
			itemId: sugar,
			qtyBase: 10,
			unitCostCents: 1,
			occurredAt: T0 - DAY,
			userId: null
		});
		await changeMeasure(db, sugar, { dimension: 'count' }, null, T0);
		await recordCount(db, {
			occurredAt: T0 + 1,
			userId: null,
			counts: [{ itemId: sugar, actualBase: 300, reason: 'Recounted' }]
		});
		expect(item(sugar).needsCountAt).toBeNull();
		expect(item(sugar).onHandBase).toBe(300);
	});

	it('ledger writers reject dates before an unconverted change', async () => {
		const milk = await milkWithOpening();
		await changeMeasure(db, milk, { dimension: 'mass' }, null, T0);
		const at = (d: number) => ({
			purchase: async () =>
				await recordPurchase(db, {
					itemId: milk,
					qtyBase: 10,
					totalCents: 30,
					occurredAt: d,
					userId: null,
					expenseLineId: crypto.randomUUID()
				}),
			count: async () =>
				await recordCount(db, {
					occurredAt: d,
					userId: null,
					counts: [{ itemId: milk, actualBase: 5, reason: 'Counted' }]
				}),
			opening: async () =>
				await recordOpening(db, {
					itemId: milk,
					qtyBase: 5,
					unitCostCents: 3,
					occurredAt: d,
					userId: null
				}),
			override: async () =>
				await overrideAverageCost(db, { itemId: milk, unitCostCents: 3, occurredAt: d, userId: null }),
			derived: async () =>
				await recordDerivedMovement(db, {
					itemId: milk,
					type: 'make',
					qtyBase: -1,
					unitCostCents: 3,
					occurredAt: d,
					createdBy: null
				})
		});
		const early = at(T0 - 1);
		for (const write of Object.values(early)) {
			expect(fieldsOf(write)).toEqual({ occurredAt: SWITCHED });
		}
		expect(movements(milk)).toHaveLength(2);
		const late = at(T0 + 1);
		for (const write of [late.opening, late.purchase, late.override, late.count, late.derived])
			expect(write).not.toThrow();
	});

	it('a converted switch leaves past make costs alone after the cost window changed', async () => {
		const milk = await milkWithOpening();
		await recordPurchase(db, {
			itemId: milk,
			qtyBase: 250,
			totalCents: 750,
			occurredAt: T0 - 5 * DAY,
			userId: null,
			expenseLineId: 'x1'
		});
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Custard',
				yieldCount: '4',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cup' })],
				lines: [ingDraft(milk, { amount: '25', unit: 'ml', stage: 'bake' })]
			})
		);
		const bake = (await getRecipe(db, recipeId))!.stages.find((s) => s.name === 'Bake')!;
		const { sessionId } = await saveSession(db, {
			recipeId,
			stopStageId: bake.id,
			from: { kind: 'scratch', batches: 1 },
			count: 4,
			location: 'pantry',
			links: {},
			occurredAt: T0 - 2 * DAY,
			userId: null
		} as SaveInput);
		const session = () =>
			db.select().from(makeSessions).where(eq(makeSessions.id, sessionId)).get()!;
		const lines = () =>
			db.select().from(makeSessionLines).where(eq(makeSessionLines.sessionId, sessionId)).all();
		const sessionBefore = session();
		const linesBefore = lines();
		expect(sessionBefore.costCents).toBeGreaterThan(0);

		// A narrower window would now cost that past session differently.
		await updateItem(db, milk, { ...milkInput, costWindow: 1 });
		const milkLine = linesBefore.find((l) => l.itemId === milk)!;
		expect(Math.abs(await avgCostAt(db, milk, T0 - 2 * DAY) - milkLine.unitCostCents!)).toBeGreaterThan(
			1e-6
		);

		await changeMeasure(db, milk, { dimension: 'mass', gramsPerMl: 0.88 }, null, T0);
		expect(session().costCents).toBe(sessionBefore.costCents);
		const after = new Map(lines().map((l) => [l.id, l]));
		for (const l of linesBefore) expect(after.get(l.id)!.costCents).toBe(l.costCents);
	});

	it('a switch without a weight refuses while stock is dated after it', async () => {
		const milk = (await createItem(db, milkInput)).id;
		await recordOpening(db, {
			itemId: milk,
			qtyBase: 500,
			unitCostCents: 2,
			occurredAt: T0 + 3 * DAY,
			userId: null
		});
		expect(fieldsOf(async () => await changeMeasure(db, milk, { dimension: 'mass' }, null, T0))).toEqual({
			dimension:
				'Milk has stock dated Nov 23, 2026. Enter the weight to convert it, or switch after that date.'
		});
		expect(changes(milk)).toHaveLength(0);
		expect(movements(milk)).toHaveLength(1);
		expect(item(milk).dimension).toBe('volume');
		expect((await changeMeasure(db, milk, { dimension: 'mass', gramsPerMl: 1 }, null, T0)).converted).toBe(
			true
		);
	});

	it('a converted switch after an unconverted one converts only rows on or after it', async () => {
		const milk = await milkWithOpening();
		const opening = movements(milk)[0];
		await changeMeasure(db, milk, { dimension: 'count' }, null, T0);
		await recordPurchase(db, {
			itemId: milk,
			qtyBase: 10,
			totalCents: 30,
			occurredAt: T0 + DAY,
			userId: null,
			expenseLineId: 'x1'
		});
		const zeroId = movements(milk).find((m) => m.occurredAt === T0)!.id;
		const purchaseId = movements(milk).find((m) => m.type === 'purchase')!.id;

		const r = await changeMeasure(db, milk, { dimension: 'mass', gramsPerEach: 50 }, null, T0 + 2 * DAY);
		expect(r.converted).toBe(true);

		const rows = new Map(movements(milk).map((m) => [m.id, m]));
		expect(rows.get(opening.id)).toEqual(opening);
		expect(rows.get(zeroId)!.countedBase).toBe(0);
		expect(rows.get(purchaseId)!.qtyBase).toBeCloseTo(500, 9);
		expect(rows.get(purchaseId)!.unitCostCents).toBeCloseTo(3 / 50, 12);
		const after = item(milk);
		expect(after.dimension).toBe('mass');
		expect(after.gramsPerEach).toBe(50);
		expect(after.onHandBase).toBeCloseTo(500, 9);
		expect(after.avgCostCentsPerBase).toBeCloseTo(3 / 50, 12);
		const state = await recomputeItem(db, milk);
		expect(Math.abs(state.onHandBase - 500)).toBeLessThan(1e-6);
		expect(Math.abs(state.avgCostCentsPerBase - 3 / 50)).toBeLessThan(1e-6);

		// Older rows still read in the unit they were recorded in.
		expect(unitForRowAt(db, milk, opening.occurredAt)).toEqual({
			dimension: 'volume',
			displayUnit: 'ml'
		});
		expect(unitForRowAt(db, milk, T0 + DAY)).toEqual({ dimension: 'mass', displayUnit: 'g' });
		expect(avgCostAt(db, milk, T0 - DAY)).toBe(2);
		// The first switch still guards against backdating into the old unit.
		expect(latestUnconvertedChange(db, milk)).toEqual({ at: T0, toDimension: 'count' });
		expect(
			fieldsOf(async () =>
				await recordOpening(db, {
					itemId: milk,
					qtyBase: 5,
					unitCostCents: 3,
					occurredAt: T0 - 1,
					userId: null
				})
			).occurredAt
		).toBe('Milk was switched to count on Nov 20, 2026. Use a later date.');
	});

	it("made and batch items can't change", async () => {
		const made = await createItem(db, {
			name: 'Cookie',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each'
		});
		const batch = await createItem(db, {
			name: 'Dough',
			kind: 'ingredient',
			dimension: 'batch',
			displayUnit: 'batch'
		});
		expect(canChangeMeasure(made)).toBe(false);
		expect(canChangeMeasure(batch)).toBe(false);
		expect(canChangeMeasure((await getItem(db, await milkWithOpening()))!)).toBe(true);
		expect(() =>
			changeMeasure(db, made.id, { dimension: 'mass', gramsPerEach: 30 }, null, T0)
		).toThrow(ValidationError);
		expect(() => changeMeasure(db, batch.id, { dimension: 'mass' }, null, T0)).toThrow(
			ValidationError
		);
		expect(changes(made.id)).toHaveLength(0);
	});

	it('is a no-op when the dimension is unchanged', async () => {
		const milk = await milkWithOpening();
		const before = item(milk);
		expect((await changeMeasure(db, milk, { dimension: 'volume' }, null, T0)).converted).toBe(true);
		expect(item(milk)).toEqual(before);
		expect(changes(milk)).toHaveLength(0);
	});
});

describe('updateItem rejects a dimension change', () => {
	it('once the item has stock or packages, even from a stale form after a switch', async () => {
		const milk = await milkWithOpening();
		expect(
			fieldsOf(async () => await updateItem(db, milk, { ...milkInput, dimension: 'mass', displayUnit: 'g' }))
		).toEqual({ dimension: 'Use Change measure to switch how this item is measured.' });
		await changeMeasure(db, milk, { dimension: 'mass', gramsPerMl: 0.88 }, null, T0);
		// The other tab still says volume.
		expect(fieldsOf(async () => await updateItem(db, milk, milkInput)).dimension).toBe(
			'Use Change measure to switch how this item is measured.'
		);
		expect(item(milk).dimension).toBe('mass');
	});

	it('still switches through Save with no stock or packages', async () => {
		const id = (await createItem(db, { ...milkInput, name: 'Cream' })).id;
		expect(
			(await updateItem(db, id, { ...milkInput, name: 'Cream', dimension: 'mass', displayUnit: 'g' }))
				.dimension
		).toBe('mass');
	});
});

describe('measurePreview', () => {
	it('says what converts, and which recipe units keep working', async () => {
		const milk = await milkWithOpening();
		await recordCount(db, {
			occurredAt: T0,
			userId: null,
			counts: [{ itemId: milk, actualBase: 250, reason: 'Counted' }]
		});
		expect(measurePreview(db, milk, { dimension: 'mass', gramsPerMl: 0.88 })).toEqual({
			converted: true,
			text: 'Converts 250 ml on hand to 220 g, plus the average cost, package sizes, the minimum and past purchases.'
		});
		await saveRecipe(
			db,
			recipeDraft({
				name: 'Pudding',
				lines: [
					ingDraft(milk, { amount: '2', unit: 'tsp' }),
					ingDraft(milk, { amount: '1', unit: 'cup' })
				]
			})
		);
		expect((await measurePreview(db, milk, { dimension: 'mass', gramsPerMl: 0.88 })).text).toBe(
			'Converts 250 ml on hand to 220 g, plus the average cost, package sizes, the minimum and past purchases. Recipes using teaspoons and cups keep working.'
		);
	});

	it('gives the warning without a weight, naming package sizes when there are any', async () => {
		const milk = await milkWithOpening();
		expect(measurePreview(db, milk, { dimension: 'mass' })).toEqual({
			converted: false,
			text: "Without a weight, the 500 ml on hand can't be converted. Stock goes to 0 g and the average cost starts over. Recount it when you can."
		});
		await addPackage(db, milk, { size: 250, unit: 'ml' });
		expect((await measurePreview(db, milk, { dimension: 'count' })).text).toBe(
			"Without a weight, the 500 ml on hand can't be converted. Stock goes to 0 each and the average cost starts over. Recount it when you can. Its package sizes need re-entering."
		);
	});
});
