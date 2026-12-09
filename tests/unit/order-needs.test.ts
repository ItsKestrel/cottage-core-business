import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { orders } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, updateItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import {
	createOrder,
	getOrder,
	setOrderBatches,
	type OrderLineInput
} from '../../src/lib/core/orders/orders';
import { orderNeeds } from '../../src/lib/core/orders/needs';
import { setAside } from '../../src/lib/core/orders/set-aside';
import { updateSettings } from '../../src/lib/core/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let flour: string;
let butter: string;

async function ingredient(name: string, onHand: number): Promise<string> {
	const id = (
		await createItem(db, {
			name,
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	await recordOpening(db, {
		itemId: id,
		qtyBase: onHand,
		unitCostCents: 1,
		occurredAt: NOW,
		userId: null
	});
	return id;
}

const outputOf = async (recipeId: string) =>
	(await getRecipe(db, recipeId))!.stages.find((s) => s.outputItem)!.outputItem!.id;

/** Sugar cookies: 30 cookies a batch, 500 g flour a batch (plus whatever `extra` lines). */
async function sugarCookies(extra: ReturnType<typeof ingDraft>[] = []): Promise<string> {
	return await saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookies',
			yieldCount: '30',
			stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '500' }), ...extra]
		})
	);
}

/** A product that packs `amount` of a made item. */
async function product(name: string, itemId: string, amount = '1', unit = 'each'): Promise<string> {
	const id = (await createProduct(db, { name, priceCents: 300, taxable: false, forSale: true })).id;
	await saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount, unit }]);
	return id;
}

async function order(lines: OrderLineInput[]): Promise<string> {
	return (
		await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines
			},
			null,
			NOW
		)
	).id;
}

const productLine = (productId: string, qty: number): OrderLineInput => ({
	kind: 'product',
	productId,
	qty,
	discount: null
});

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	flour = await ingredient('Flour', 600);
	butter = await ingredient('Butter', 1000);
});

describe('orderNeeds batches', () => {
	it('rounds up to whole batches and shows the extra', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes).toHaveLength(1);
		expect(needs.recipes[0]).toMatchObject({
			recipeId: r,
			recipeName: 'Sugar cookies',
			neededBase: 44,
			unitLabel: 'cookie',
			basePerBatch: 30,
			batches: 2,
			overridden: false,
			extraBase: 16,
			text: '44 cookies; 16 extra go to stock'
		});
	});

	it('the owner can set a different number of batches, and clear it', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		await setOrderBatches(db, o, r, 1.5);
		expect((await orderNeeds(db, o)).recipes[0]).toMatchObject({
			batches: 1.5,
			overridden: true,
			extraBase: 1
		});
		await setOrderBatches(db, o, r, 2.25);
		expect((await orderNeeds(db, o)).recipes[0].batches).toBe(2.25);
		await setOrderBatches(db, o, r, null);
		expect((await orderNeeds(db, o)).recipes[0]).toMatchObject({ batches: 2, overridden: false });
	});

	it('refuses batches that are 0 or have more than 2 decimals', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		await expect(setOrderBatches(db, o, r, 0)).rejects.toThrow(ValidationError);
		await expect(setOrderBatches(db, o, r, 1.255)).rejects.toThrow(ValidationError);
		await expect(setOrderBatches(db, o, r, Number.NaN)).rejects.toThrow(ValidationError);
	});

	it('refuses batches on a picked-up or cancelled order', async () => {
		const r = await sugarCookies();
		for (const status of ['picked_up', 'cancelled'] as const) {
			const o = await order([
				productLine(await product(`Cookie ${status}`, await outputOf(r)), 44)
			]);
			await db.update(orders).set({ status }).where(eq(orders.id, o)).run();
			let err: unknown;
			try {
				await setOrderBatches(db, o, r, 1.5);
			} catch (e) {
				err = e;
			}
			expect(err).toBeInstanceOf(ValidationError);
			expect((err as ValidationError).fields).toEqual({ batches: 'This order is closed' });
		}
	});

	it('says "goes" for exactly 1 extra', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 29)]);
		expect((await orderNeeds(db, o)).recipes[0].text).toBe('29 cookies; 1 extra goes to stock');
	});

	it('a custom line with the recipe adds to the same recipe', async () => {
		const r = await sugarCookies();
		const o = await order([
			productLine(await product('Cookie', await outputOf(r)), 44),
			{
				kind: 'custom',
				description: 'Extra cookies',
				qty: 12,
				priceCents: 100,
				recipeId: r,
				taxable: false,
				discount: null
			}
		]);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes).toHaveLength(1);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 56, batches: 2, extraBase: 4 });
	});

	it('a custom line without a recipe needs nothing', async () => {
		const o = await order([
			{
				kind: 'custom',
				description: 'Name piping',
				qty: 1,
				priceCents: 500,
				recipeId: null,
				taxable: false,
				discount: null
			}
		]);
		expect(await orderNeeds(db, o)).toEqual({
			recipes: [],
			ingredients: [],
			warnings: [],
			allSetAside: false
		});
	});

	it('a stage with no batch size warns instead of throwing', async () => {
		const icing = await saveRecipe(
			db,
			recipeDraft({
				name: 'Royal icing',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })],
				lines: [ingDraft(butter, { amount: '300' })]
			})
		);
		const o = await order([
			productLine(await product('Icing tub', await outputOf(icing), '100', 'g'), 2)
		]);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes[0]).toMatchObject({
			recipeName: 'Royal icing',
			neededBase: 200,
			basePerBatch: null,
			batches: 0,
			extraBase: 0
		});
		expect(needs.recipes[0].text).toContain('batch size');
		expect(needs.ingredients).toEqual([]);
		expect(needs.warnings).toContain(
			"Royal icing: ingredients can't be worked out until it has a batch size"
		);
	});

	it('an archived product on the order still computes', async () => {
		const r = await sugarCookies();
		const p = await product('Cookie', await outputOf(r));
		const o = await order([productLine(p, 44)]);
		await archiveProduct(db, p);
		expect((await orderNeeds(db, o)).recipes[0]).toMatchObject({ neededBase: 44, batches: 2 });
	});
});

describe('orderNeeds with stock set aside', () => {
	const firstLine = async (o: string) => (await getOrder(db, o, '2026-11-27'))!.lines[0].id;

	it('counts only what is not set aside', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 30)]);
		await setAside(db, o, await firstLine(o), 6, NOW);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes).toHaveLength(1);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 24, setAsideBase: 6, batches: 1 });
		expect(needs.recipes[0].text).toContain('· 6 cookies set aside');
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Flour', 500]]);
		expect(needs.allSetAside).toBe(false);
	});

	it('drops a recipe whose lines are all set aside, and says allSetAside', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 30)]);
		await setAside(db, o, await firstLine(o), 30, NOW);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes).toEqual([]);
		expect(needs.ingredients).toEqual([]);
		expect(needs.allSetAside).toBe(true);
	});
});

describe('orderNeeds ingredients', () => {
	it('counts only the stages up to the one the order needs', async () => {
		const r = await saveRecipe(
			db,
			recipeDraft({
				name: 'Cookies',
				yieldCount: '30',
				stages: [
					stageDraft({ key: 'dough', name: 'Dough', unit: 'batch' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
				],
				lines: [
					ingDraft(flour, { amount: '500', stage: 'dough' }),
					ingDraft(butter, { amount: '250', stage: 'bake' })
				]
			})
		);
		const dough = (await getRecipe(db, r))!.stages.find((s) => s.name === 'Dough')!.outputItem!.id;
		const o = await order([productLine(await product('Dough tub', dough, '1', 'batch'), 1)]);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 1, batches: 1 });
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Flour', 500]]);
	});

	it('an untracked ingredient is never short', async () => {
		const r = await sugarCookies();
		await updateItem(db, flour, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			untracked: true
		});
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		expect((await orderNeeds(db, o)).ingredients[0]).toMatchObject({
			itemName: 'Flour',
			neededBase: 1000,
			shortBase: 0,
			shortText: null,
			onHandText: 'not tracked',
			untracked: true
		});
	});

	it('sums the ingredients at the batches, with what is short', async () => {
		const r = await sugarCookies();
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		const needs = await orderNeeds(db, o);
		expect(needs.ingredients).toEqual([
			{
				itemId: flour,
				itemName: 'Flour',
				neededBase: 1000,
				onHandBase: 600,
				shortBase: 400,
				unitLabel: 'g',
				amountText: '1000 g',
				onHandText: '600 g',
				shortText: 'short 400 g',
				untracked: false
			}
		]);
		// At the owner's 1 batch nothing is short.
		await setOrderBatches(db, o, r, 1);
		expect((await orderNeeds(db, o)).ingredients[0]).toMatchObject({
			neededBase: 500,
			shortBase: 0,
			shortText: null
		});
	});

	it("includes a linked recipe's ingredients at the linked batches, not the linked item", async () => {
		const dough = await saveRecipe(
			db,
			recipeDraft({
				name: 'Dough',
				stages: [stageDraft({ unit: 'batch' })],
				lines: [ingDraft(butter, { amount: '250' })]
			})
		);
		const r = await sugarCookies([ingDraft(await outputOf(dough), { amount: '1', unit: 'batch' })]);
		const o = await order([productLine(await product('Cookie', await outputOf(r)), 44)]);
		const needs = await orderNeeds(db, o);
		expect(needs.recipes.map((x) => x.recipeName)).toEqual(['Sugar cookies']);
		const byName = Object.fromEntries(needs.ingredients.map((i) => [i.itemName, i.neededBase]));
		expect(byName).toEqual({ Butter: 500, Flour: 1000 });
		expect(needs.warnings).toEqual([]);
	});
});
