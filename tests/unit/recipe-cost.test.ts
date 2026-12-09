import { beforeEach, describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { madeItemCost } from '../../src/lib/core/recipes/links';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import {
	costRecipe,
	isLowMargin,
	marginOf,
	qtyBaseOf,
	recipeWarnings,
	type WarningLine
} from '../../src/lib/recipe-cost';
import { openTestDb } from './helpers/db';

const flour = {
	kind: 'ingredient',
	qtyBase: 500,
	per: 'batch',
	centsPerBase: 0.2,
	hasCost: true
} as const;
const sugar = {
	kind: 'ingredient',
	qtyBase: 200,
	per: 'batch',
	centsPerBase: 0.1,
	hasCost: true
} as const;
const bag = { kind: 'packaging', qtyBase: 1, per: 'item', centsPerBase: 5, hasCost: true } as const;
const gas = { kind: 'extra', cents: 50, per: 'batch' } as const;
const label = { kind: 'extra', cents: 2, per: 'item' } as const;

describe('costRecipe', () => {
	it('adds ingredients, per-item packaging and extras', () => {
		const c = costRecipe([flour, sugar, bag, gas, label], 12);
		expect(c.lineCents).toEqual([100, 20, 60, 50, 24]);
		expect(c.batchCents).toBe(254);
		expect(c.perItemCents).toBeCloseTo(21.1667, 4);
		expect(c.missingCost).toBe(false);
	});
	it('flags a line with no cost yet', () => {
		const c = costRecipe([{ ...flour, centsPerBase: 0, hasCost: false }, sugar], 10);
		expect(c.missingCost).toBe(true);
		expect(c.batchCents).toBe(20);
	});
	it('works out margin and the low-margin flag', () => {
		const c = costRecipe([flour, sugar, bag, gas, label], 12);
		expect(marginOf(300, c.perItemCents).marginPercent).toBeCloseTo(92.944, 3);
		expect(marginOf(0, 10).marginPercent).toBeNull();
		expect(isLowMargin(25, c, 30)).toBe(true); // 21.17 of 25 is a 15% margin
		expect(isLowMargin(300, c, 30)).toBe(false);
		expect(isLowMargin(25, { ...c, missingCost: true }, 30)).toBe(false);
		expect(isLowMargin(0, c, 30)).toBe(false);
	});
	it('gives 0 per item for a zero yield', () => {
		expect(costRecipe([gas], 0).perItemCents).toBe(0);
	});
	it('a line with no conversion yet costs 0 and marks the cost incomplete', () => {
		const c = costRecipe([{ ...flour, qtyBase: null }, sugar], 10);
		expect(c.lineCents[0]).toBe(0);
		expect(c.missingCost).toBe(true);
	});
});

const mass = {
	dimension: 'mass',
	gramsPerMl: null,
	gramsPerEach: null,
	basePerBatch: null
} as const;
const w = (over: Partial<WarningLine>): WarningLine => ({
	kind: 'ingredient',
	itemId: 'f',
	itemName: 'Flour',
	qty: 300,
	unit: 'g',
	per: 'batch',
	units: mass,
	onHandBase: 400,
	...over
});

describe('recipeWarnings', () => {
	it('warns about a unit with no conversion yet', () => {
		expect(recipeWarnings([w({ qty: 2, unit: 'cup' })], 12, 1)).toEqual([
			{
				kind: 'conversion',
				itemId: 'f',
				message: 'Flour: Add how much 1 cup weighs to use volume units for this item'
			}
		]);
	});
	it('an untracked line gives no short warning', () => {
		expect(recipeWarnings([w({ onHandBase: 0, untracked: true })], 12, 1)).toEqual([]);
		expect(
			recipeWarnings([w({ onHandBase: 0, untracked: true, unit: 'cup', qty: 2 })], 12, 1)
		).toEqual([
			{
				kind: 'conversion',
				itemId: 'f',
				message: 'Flour: Add how much 1 cup weighs to use volume units for this item'
			}
		]);
	});
	it('adds lines for the same item before checking stock', () => {
		expect(recipeWarnings([w({}), w({ qty: 200 })], 12, 1)).toEqual([
			{ kind: 'short', itemId: 'f', message: 'Short on Flour: need 500 g, have 400 g' }
		]);
		expect(recipeWarnings([w({})], 12, 1)).toEqual([]);
		expect(recipeWarnings([w({})], 12, 2)[0].message).toBe(
			'Short on Flour: need 600 g, have 400 g'
		);
	});
	it('counts per-item packaging by the yield, and negative stock as 0', () => {
		const bags = w({
			kind: 'packaging',
			itemId: 'b',
			itemName: 'Bags',
			qty: 1,
			unit: 'each',
			per: 'item',
			units: { dimension: 'count', gramsPerMl: null, gramsPerEach: null, basePerBatch: null },
			onHandBase: -3
		});
		expect(recipeWarnings([bags], 12, 1)[0].message).toBe(
			'Short on Bags: need 12 each, have 0 each'
		);
	});
});

describe('qtyBaseOf', () => {
	it('returns null instead of throwing', () => {
		expect(qtyBaseOf(2, 'cup', mass)).toBeNull();
		expect(qtyBaseOf(2, 'kg', mass)).toBe(2000);
	});
});

describe('madeItemCost', () => {
	let db: CoreDb;
	let sugar: string;
	beforeEach(async () => {
		db = await openTestDb();
		sugar = (
			await createItem(db, {
				name: 'Sugar',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(db, {
			itemId: sugar,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: Date.now() - 1000,
			userId: null
		});
	});
	const icing = async (amountPerBatch = '600') =>
		await saveRecipe(
			db,
			recipeDraft({
				name: 'Royal icing',
				stages: [stageDraft({ unit: 'mass', amountPerBatch, amountUnit: 'g' })],
				lines: [ingDraft(sugar, { amount: '300' })]
			})
		);
	const itemOf = async (id: string) => (await getRecipe(db, id))!.stages[0].outputItem!.id;

	it('costs a never-made item from its recipe', async () => {
		expect(await madeItemCost(db, await itemOf(await icing()))).toEqual({
			centsPerBase: 0.5,
			incomplete: false
		});
	});

	it('uses the average once lots are made', async () => {
		const item = await itemOf(await icing());
		await recordOpening(db, {
			itemId: item,
			qtyBase: 600,
			unitCostCents: 0.8,
			occurredAt: Date.now() - 500,
			userId: null
		});
		expect((await madeItemCost(db, item)).centsPerBase).toBeCloseTo(0.8, 9);
		// Before that row, it falls back to the recipe.
		expect((await madeItemCost(db, item, Date.now() - 900)).centsPerBase).toBeCloseTo(0.5, 9);
	});

	it('is incomplete with no amount per batch', async () => {
		expect(await madeItemCost(db, await itemOf(await icing('')))).toEqual({
			centsPerBase: 0,
			incomplete: true
		});
	});

	it('rolls up only to the producing stage', async () => {
		const id = await saveRecipe(
			db,
			recipeDraft({
				name: 'Cookies',
				stages: [
					stageDraft({ key: 'd', name: 'Dough', unit: 'batch' }),
					stageDraft({ key: 'b', name: 'Bake' })
				],
				lines: [
					ingDraft(sugar, { amount: '100', stage: 'd' }),
					ingDraft(sugar, { amount: '50', stage: 'b' })
				]
			})
		);
		const r = (await getRecipe(db, id))!;
		expect(await madeItemCost(db, r.stages[0].outputItem!.id)).toEqual({
			centsPerBase: 100,
			incomplete: false
		});
		// 150 cents per batch of 12.
		expect((await madeItemCost(db, r.stages[1].outputItem!.id)).centsPerBase).toBeCloseTo(12.5, 9);
		expect(r.cost.batchCents).toBeCloseTo(150, 9);
	});
});
