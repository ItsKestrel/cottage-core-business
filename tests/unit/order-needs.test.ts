import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { orders } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, updateItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { archiveProduct, createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import {
	createOrder,
	getOrder,
	setOrderBatches,
	type OrderLineInput
} from '../../src/lib/server/orders/orders';
import { orderNeeds } from '../../src/lib/server/orders/needs';
import { setAside } from '../../src/lib/server/orders/set-aside';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: AppDb;
let flour: string;
let butter: string;

function ingredient(name: string, onHand: number): string {
	const id = createItem(db, {
		name,
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: id,
		qtyBase: onHand,
		unitCostCents: 1,
		occurredAt: NOW,
		userId: null
	});
	return id;
}

const outputOf = (recipeId: string) =>
	getRecipe(db, recipeId)!.stages.find((s) => s.outputItem)!.outputItem!.id;

/** Sugar cookies: 30 cookies a batch, 500 g flour a batch (plus whatever `extra` lines). */
function sugarCookies(extra: ReturnType<typeof ingDraft>[] = []): string {
	return saveRecipe(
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
function product(name: string, itemId: string, amount = '1', unit = 'each'): string {
	const id = createProduct(db, { name, priceCents: 300, taxable: false, forSale: true }).id;
	saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount, unit }]);
	return id;
}

function order(lines: OrderLineInput[]): string {
	return createOrder(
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
	).id;
}

const productLine = (productId: string, qty: number): OrderLineInput => ({
	kind: 'product',
	productId,
	qty,
	discount: null
});

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	flour = ingredient('Flour', 600);
	butter = ingredient('Butter', 1000);
});

describe('orderNeeds batches', () => {
	it('rounds up to whole batches and shows the extra', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		const needs = orderNeeds(db, o);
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

	it('the owner can set a different number of batches, and clear it', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		setOrderBatches(db, o, r, 1.5);
		expect(orderNeeds(db, o).recipes[0]).toMatchObject({
			batches: 1.5,
			overridden: true,
			extraBase: 1
		});
		setOrderBatches(db, o, r, 2.25);
		expect(orderNeeds(db, o).recipes[0].batches).toBe(2.25);
		setOrderBatches(db, o, r, null);
		expect(orderNeeds(db, o).recipes[0]).toMatchObject({ batches: 2, overridden: false });
	});

	it('refuses batches that are 0 or have more than 2 decimals', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		expect(() => setOrderBatches(db, o, r, 0)).toThrow(ValidationError);
		expect(() => setOrderBatches(db, o, r, 1.255)).toThrow(ValidationError);
		expect(() => setOrderBatches(db, o, r, Number.NaN)).toThrow(ValidationError);
	});

	it('refuses batches on a picked-up or cancelled order', () => {
		const r = sugarCookies();
		for (const status of ['picked_up', 'cancelled'] as const) {
			const o = order([productLine(product(`Cookie ${status}`, outputOf(r)), 44)]);
			db.update(orders).set({ status }).where(eq(orders.id, o)).run();
			let err: unknown;
			try {
				setOrderBatches(db, o, r, 1.5);
			} catch (e) {
				err = e;
			}
			expect(err).toBeInstanceOf(ValidationError);
			expect((err as ValidationError).fields).toEqual({ batches: 'This order is closed' });
		}
	});

	it('says "goes" for exactly 1 extra', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 29)]);
		expect(orderNeeds(db, o).recipes[0].text).toBe('29 cookies; 1 extra goes to stock');
	});

	it('a custom line with the recipe adds to the same recipe', () => {
		const r = sugarCookies();
		const o = order([
			productLine(product('Cookie', outputOf(r)), 44),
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
		const needs = orderNeeds(db, o);
		expect(needs.recipes).toHaveLength(1);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 56, batches: 2, extraBase: 4 });
	});

	it('a custom line without a recipe needs nothing', () => {
		const o = order([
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
		expect(orderNeeds(db, o)).toEqual({
			recipes: [],
			ingredients: [],
			warnings: [],
			allSetAside: false
		});
	});

	it('a stage with no batch size warns instead of throwing', () => {
		const icing = saveRecipe(
			db,
			recipeDraft({
				name: 'Royal icing',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })],
				lines: [ingDraft(butter, { amount: '300' })]
			})
		);
		const o = order([productLine(product('Icing tub', outputOf(icing), '100', 'g'), 2)]);
		const needs = orderNeeds(db, o);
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

	it('an archived product on the order still computes', () => {
		const r = sugarCookies();
		const p = product('Cookie', outputOf(r));
		const o = order([productLine(p, 44)]);
		archiveProduct(db, p);
		expect(orderNeeds(db, o).recipes[0]).toMatchObject({ neededBase: 44, batches: 2 });
	});
});

describe('orderNeeds with stock set aside', () => {
	const firstLine = (o: string) => getOrder(db, o, '2026-11-27')!.lines[0].id;

	it('counts only what is not set aside', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 30)]);
		setAside(db, o, firstLine(o), 6, NOW);
		const needs = orderNeeds(db, o);
		expect(needs.recipes).toHaveLength(1);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 24, setAsideBase: 6, batches: 1 });
		expect(needs.recipes[0].text).toContain('· 6 cookies set aside');
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Flour', 500]]);
		expect(needs.allSetAside).toBe(false);
	});

	it('drops a recipe whose lines are all set aside, and says allSetAside', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 30)]);
		setAside(db, o, firstLine(o), 30, NOW);
		const needs = orderNeeds(db, o);
		expect(needs.recipes).toEqual([]);
		expect(needs.ingredients).toEqual([]);
		expect(needs.allSetAside).toBe(true);
	});
});

describe('orderNeeds ingredients', () => {
	it('counts only the stages up to the one the order needs', () => {
		const r = saveRecipe(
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
		const dough = getRecipe(db, r)!.stages.find((s) => s.name === 'Dough')!.outputItem!.id;
		const o = order([productLine(product('Dough tub', dough, '1', 'batch'), 1)]);
		const needs = orderNeeds(db, o);
		expect(needs.recipes[0]).toMatchObject({ neededBase: 1, batches: 1 });
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Flour', 500]]);
	});

	it('an untracked ingredient is never short', () => {
		const r = sugarCookies();
		updateItem(db, flour, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			untracked: true
		});
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		expect(orderNeeds(db, o).ingredients[0]).toMatchObject({
			itemName: 'Flour',
			neededBase: 1000,
			shortBase: 0,
			shortText: null,
			onHandText: 'not tracked',
			untracked: true
		});
	});

	it('sums the ingredients at the batches, with what is short', () => {
		const r = sugarCookies();
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		const needs = orderNeeds(db, o);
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
		setOrderBatches(db, o, r, 1);
		expect(orderNeeds(db, o).ingredients[0]).toMatchObject({
			neededBase: 500,
			shortBase: 0,
			shortText: null
		});
	});

	it("includes a linked recipe's ingredients at the linked batches, not the linked item", () => {
		const dough = saveRecipe(
			db,
			recipeDraft({
				name: 'Dough',
				stages: [stageDraft({ unit: 'batch' })],
				lines: [ingDraft(butter, { amount: '250' })]
			})
		);
		const r = sugarCookies([ingDraft(outputOf(dough), { amount: '1', unit: 'batch' })]);
		const o = order([productLine(product('Cookie', outputOf(r)), 44)]);
		const needs = orderNeeds(db, o);
		expect(needs.recipes.map((x) => x.recipeName)).toEqual(['Sugar cookies']);
		const byName = Object.fromEntries(needs.ingredients.map((i) => [i.itemName, i.neededBase]));
		expect(byName).toEqual({ Butter: 500, Flour: 1000 });
		expect(needs.warnings).toEqual([]);
	});
});
