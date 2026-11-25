import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import {
	ARCHIVED_NAME,
	archiveItem,
	createItem,
	findItemByName,
	updateItem
} from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { createProduct, getProduct } from '../../src/lib/server/products/products';
import {
	archiveRecipe,
	getRecipe,
	listRecipes,
	recipeForProduct,
	restoreRecipe,
	saveRecipe,
	toDraft
} from '../../src/lib/server/recipes/recipes';
import type { RecipeDraft, RecipeLineDraft } from '../../src/lib/recipe-draft';

let db: AppDb;
let flour: string;
let bags: string;

beforeEach(() => {
	db = openDb(':memory:');
	flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flour,
		qtyBase: 2267.96,
		unitCostCents: 499 / 2267.96,
		occurredAt: Date.now() - 1000,
		userId: null
	});
	bags = createItem(db, {
		name: 'Bags',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	recordOpening(db, {
		itemId: bags,
		qtyBase: 100,
		unitCostCents: 5,
		occurredAt: Date.now() - 1000,
		userId: null
	});
});

const ing = (
	over: Partial<Extract<RecipeLineDraft, { kind: 'ingredient' }>> = {}
): RecipeLineDraft => ({
	key: 'l' + Math.random(),
	kind: 'ingredient',
	itemId: flour,
	amount: '500',
	unit: 'g',
	container: null,
	...over
});
const draft = (over: Partial<RecipeDraft> = {}): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '12',
	productId: '',
	method: '',
	notes: '',
	containers: [],
	lines: [ing()],
	...over
});

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}
const get = (id: string) => getRecipe(db, id)!;

describe('saveRecipe', () => {
	it('saves containers and lines and costs them', () => {
		const id = saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry mix' }],
				lines: [
					ing({ container: 'c1' }),
					{ key: 'p', kind: 'packaging', itemId: bags, amount: '1', unit: 'each', per: 'item' },
					{ key: 'x', kind: 'extra', description: 'Oven gas', cost: '0.50', per: 'batch' }
				]
			})
		);
		const r = get(id);
		expect(r.containers).toMatchObject([{ number: 1, name: 'Dry mix' }]);
		const line = r.lines[0];
		expect(line.kind).toBe('ingredient');
		if (line.kind !== 'extra') expect(line.containerId).toBe(r.containers[0].id);
		expect(r.cost.batchCents).toBeCloseTo(500 * (499 / 2267.96) + 12 * 5 + 50, 2);
		expect(r.cost.missingCost).toBe(false);
	});

	it('a during-baking ingredient has no container', () => {
		const r = get(saveRecipe(db, draft()));
		const line = r.lines[0];
		expect(line.kind === 'ingredient' && line.containerId).toBeNull();
	});

	it('saves a fraction amount: 1/2 cup is qty 0.5', () => {
		const r = get(saveRecipe(db, draft({ lines: [ing({ amount: '1/2', unit: 'cup' })] })));
		expect(r.lines[0]).toMatchObject({ qty: 0.5, unit: 'cup' });
	});

	it('saves a fraction amount: 1 1/2 cup is qty 1.5', () => {
		const r = get(saveRecipe(db, draft({ lines: [ing({ amount: '1 1/2', unit: 'cup' })] })));
		expect(r.lines[0]).toMatchObject({ qty: 1.5 });
	});

	it('saves a unit the item cannot convert to yet, with a warning', () => {
		const r = get(saveRecipe(db, draft({ lines: [ing({ amount: '2', unit: 'cup' })] })));
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line).toMatchObject({ qty: 2, unit: 'cup', qtyBase: null });
		expect(line.warning).toMatch(/^Flour: Add how much 1 cup weighs/);
		expect(r.warnings).toHaveLength(1);
		expect(r.warnings[0].kind).toBe('conversion');
		expect(r.cost.missingCost).toBe(true);
	});

	it('adding a cup weight later fixes the recipe', () => {
		const id = saveRecipe(db, draft({ lines: [ing({ amount: '2', unit: 'cup' })] }));
		updateItem(db, flour, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			gramsPerMl: 120 / 236.5882365
		});
		const r = get(id);
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line.qtyBase).toBeCloseTo(240, 6);
		expect(line.warning).toBeNull();
		expect(r.warnings).toEqual([]);
		expect(r.cost.missingCost).toBe(false);
	});

	it('creates a new ingredient from the recipe', () => {
		const id = saveRecipe(
			db,
			draft({
				lines: [ing({ itemId: '', newItem: { name: 'Vanilla' }, amount: '1', unit: 'tsp' })]
			})
		);
		const vanilla = findItemByName(db, 'Vanilla')!;
		expect(vanilla).toMatchObject({ kind: 'ingredient', dimension: 'volume', displayUnit: 'tsp' });
		const r = get(id);
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line.itemId).toBe(vanilla.id);
		expect(r.warnings.map((w) => w.message)).toContain('Short on Vanilla: need 1 tsp, have 0 tsp');

		const id2 = saveRecipe(
			db,
			draft({
				name: 'Other',
				lines: [
					ing({ itemId: '', newItem: { name: 'Almond extract' }, amount: '1', unit: 'tsp' }),
					ing({ itemId: '', newItem: { name: ' almond  EXTRACT' }, amount: '2', unit: 'tsp' })
				]
			})
		);
		const a = get(id2).lines;
		expect(a[0].kind !== 'extra' && a[0].itemId).toBe(a[1].kind !== 'extra' && a[1].itemId);
	});

	it('creates a packaging item for a new packaging line', () => {
		saveRecipe(
			db,
			draft({
				lines: [
					{
						key: 'p',
						kind: 'packaging',
						itemId: '',
						newItem: { name: 'Ribbon' },
						amount: '1',
						unit: 'each',
						per: 'item'
					}
				]
			})
		);
		expect(findItemByName(db, 'Ribbon')).toMatchObject({ kind: 'packaging', dimension: 'count' });
	});

	it('a new item name that matches an existing item uses it', () => {
		const id = saveRecipe(
			db,
			draft({ lines: [ing({ itemId: '', newItem: { name: ' flour ' } })] })
		);
		const line = get(id).lines[0];
		expect(line.kind !== 'extra' && line.itemId).toBe(flour);
		archiveItem(db, flour);
		expect(
			fieldsOf(() =>
				saveRecipe(
					db,
					draft({ name: 'B', lines: [ing({ itemId: '', newItem: { name: 'Flour' } })] })
				)
			)
		).toEqual({ 'lines.0.item': ARCHIVED_NAME });
	});

	it('short stock gives a warning but saves', () => {
		const r = get(saveRecipe(db, draft({ lines: [ing({ amount: '3000' })] })));
		expect(r.warnings.map((w) => w.message)).toEqual([
			'Short on Flour: need 3000 g, have 2267.96 g'
		]);
	});

	it('creates a new product with the recipe', () => {
		const id = saveRecipe(db, draft({ newProduct: { name: 'Cookie', price: '3.00' } }));
		const r = get(id);
		expect(r.product).toMatchObject({ name: 'Cookie', priceCents: 300, archived: false });
		expect(getProduct(db, r.product!.id)!.recipeId).toBe(id);
		expect(recipeForProduct(db, r.product!.id)!.id).toBe(id);
		expect(recipeForProduct(db, 'nope')).toBeNull();
	});

	it('re-keys new product errors to product, and rolls back', () => {
		createProduct(db, { name: 'Cookie', priceCents: 100, taxable: true, forSale: true });
		const f = fieldsOf(() => saveRecipe(db, draft({ newProduct: { name: 'Cookie', price: '3' } })));
		expect(f).toEqual({ product: 'A product already has this name' });
		expect(listRecipes(db)).toEqual([]);
	});

	it('one recipe per product', () => {
		const p = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true });
		saveRecipe(db, draft({ productId: p.id }));
		expect(fieldsOf(() => saveRecipe(db, draft({ name: 'Other', productId: p.id })))).toEqual({
			product: 'This product is already made by Cookies'
		});
	});

	it('editing replaces lines and containers', () => {
		const id = saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry' }],
				lines: [ing({ container: 'c1' }), ing({ amount: '5' })]
			})
		);
		saveRecipe(
			db,
			draft({
				name: 'Cookies v2',
				yieldCount: '6',
				method: 'Mix.\n\n  Bake  \n',
				containers: [
					{ key: 'a', name: 'Wet' },
					{ key: 'b', name: 'Dry' }
				],
				lines: [ing({ amount: '100', container: 'b' })]
			}),
			id
		);
		const r = get(id);
		expect(r.name).toBe('Cookies v2');
		expect(r.yieldCount).toBe(6);
		expect(r.containers.map((c) => [c.number, c.name])).toEqual([
			[1, 'Wet'],
			[2, 'Dry']
		]);
		expect(r.lines).toHaveLength(1);
		expect(r.steps).toEqual(['Mix.', 'Bake']);
		expect(listRecipes(db)).toHaveLength(1);
		const d = toDraft(r);
		expect(d).toMatchObject({ name: 'Cookies v2', yieldCount: '6', productId: '' });
		expect(d.containers.map((c) => c.name)).toEqual(['Wet', 'Dry']);
		const l = d.lines[0];
		expect(l.kind === 'ingredient' && l.container).toBe(d.containers[1].key);
		// the draft saves back unchanged
		saveRecipe(db, d, id);
		expect(get(id).cost.batchCents).toBeCloseTo(100 * (499 / 2267.96), 6);
	});

	it('archived items still cost and are marked', () => {
		const id = saveRecipe(db, draft());
		const before = get(id).cost.batchCents;
		archiveItem(db, flour);
		const r = get(id);
		const line = r.lines[0];
		expect(line.kind !== 'extra' && line.itemArchived).toBe(true);
		expect(r.cost.batchCents).toBe(before);
	});

	it('an ingredient with no cost sets missingCost', () => {
		const sugar = createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		const r = get(saveRecipe(db, draft({ lines: [ing({ itemId: sugar.id })] })));
		const line = r.lines[0];
		expect(line.kind !== 'extra' && line.hasCost).toBe(false);
		expect(r.cost.missingCost).toBe(true);
	});

	it('drops empty lines', () => {
		const r = get(
			saveRecipe(
				db,
				draft({
					lines: [
						ing({ itemId: '', amount: '' }),
						{ key: 'x', kind: 'extra', description: '', cost: '', per: 'batch' },
						ing()
					]
				})
			)
		);
		expect(r.lines).toHaveLength(1);
	});

	it('refuses a packaging item on an ingredient line, and the reverse', () => {
		expect(
			fieldsOf(() => saveRecipe(db, draft({ lines: [ing({ itemId: bags, unit: 'each' })] })))
		).toEqual({
			'lines.0.item': 'Choose an item'
		});
		const sugar = createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		expect(
			fieldsOf(() =>
				saveRecipe(
					db,
					draft({
						lines: [
							{
								key: 'p',
								kind: 'packaging',
								itemId: sugar.id,
								amount: '1',
								unit: 'g',
								per: 'batch'
							}
						]
					})
				)
			)
		).toEqual({ 'lines.0.item': 'Choose an item' });
		const tape = createItem(db, {
			name: 'Tape',
			kind: 'supply',
			dimension: 'count',
			displayUnit: 'each'
		});
		expect(() =>
			saveRecipe(
				db,
				draft({
					lines: [
						{
							key: 'p',
							kind: 'packaging',
							itemId: tape.id,
							amount: '1',
							unit: 'each',
							per: 'batch'
						}
					]
				})
			)
		).not.toThrow();
	});

	it('validates fields and writes nothing on error', () => {
		saveRecipe(db, draft());
		const f = fieldsOf(() =>
			saveRecipe(db, {
				...draft({ name: 'cookies', yieldCount: '0' }),
				containers: [{ key: 'c', name: ' ' }],
				lines: [
					ing({ itemId: '' }),
					ing({ amount: '0' }),
					ing({ unit: 'bushel' }),
					ing({ container: 'zzz' }),
					ing({ itemId: '', newItem: { name: ' ' } }),
					ing({ amount: 'abc' }),
					{ key: 'x', kind: 'extra', description: '', cost: '1', per: 'batch' },
					{ key: 'y', kind: 'extra', description: 'Gas', cost: '-1', per: 'batch' }
				]
			})
		);
		expect(f).toEqual({
			name: 'A recipe already has this name',
			yieldCount: 'Yield must be a whole number from 1 to 10000',
			'containers.0.name': 'Name each container',
			'lines.0.item': 'Choose an item',
			'lines.1.amount': 'Amount must be greater than 0',
			'lines.2.unit': 'Choose a unit',
			'lines.3.container': 'Choose a container',
			'lines.4.item': 'Enter a name for the new item',
			'lines.5.amount': 'Enter an amount like 2, 1.5 or 1 1/2',
			'lines.6.description': 'Enter a description',
			'lines.7.cost': 'Cost must be 0 or more'
		});
		expect(listRecipes(db)).toHaveLength(1);
		expect(fieldsOf(() => saveRecipe(db, draft({ name: ' ' })))).toEqual({ name: 'Enter a name' });
		expect(fieldsOf(() => saveRecipe(db, draft({ yieldCount: '10001' })))).toHaveProperty(
			'yieldCount'
		);
		expect(fieldsOf(() => saveRecipe(db, draft({ yieldCount: '1.5' })))).toHaveProperty(
			'yieldCount'
		);
	});

	it('keys errors by the original line index after a blank row', () => {
		expect(
			fieldsOf(() =>
				saveRecipe(db, draft({ lines: [ing({ itemId: '', amount: '' }), ing({ amount: '0' })] }))
			)
		).toEqual({ 'lines.1.amount': 'Amount must be greater than 0' });
	});

	it('reports new-product errors together with line errors', () => {
		createProduct(db, { name: 'Cookie', priceCents: 100, taxable: true, forSale: true });
		expect(
			fieldsOf(() =>
				saveRecipe(
					db,
					draft({ newProduct: { name: 'cookie', price: '3' }, lines: [ing({ amount: '0' })] })
				)
			)
		).toEqual({
			product: 'A product already has this name',
			'lines.0.amount': 'Amount must be greater than 0'
		});
		expect(
			fieldsOf(() => saveRecipe(db, draft({ newProduct: { name: ' ', price: '3' } })))
		).toEqual({
			product: 'Enter a name'
		});
		for (const price of ['abc', '-1'])
			expect(fieldsOf(() => saveRecipe(db, draft({ newProduct: { name: 'New', price } })))).toEqual(
				{
					product: 'Price must be 0 or more'
				}
			);
		const id = saveRecipe(db, draft({ newProduct: { name: 'Free', price: '' } }));
		expect(get(id).product!.priceCents).toBe(0);
	});

	it('an archived recipe name gets the archived message', () => {
		archiveRecipe(db, saveRecipe(db, draft()));
		expect(fieldsOf(() => saveRecipe(db, draft()))).toEqual({
			name: 'An archived recipe has this name - restore it from Archived'
		});
	});

	it('archives and restores, listing only active by default', () => {
		const id = saveRecipe(db, draft());
		archiveRecipe(db, id);
		expect(get(id).archived).toBe(true);
		expect(listRecipes(db)).toEqual([]);
		expect(listRecipes(db, { includeArchived: true })).toHaveLength(1);
		restoreRecipe(db, id);
		expect(listRecipes(db)).toHaveLength(1);
	});
});
