import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { ValidationError } from '../../src/lib/core/errors';
import {
	ARCHIVED_NAME,
	archiveItem,
	createItem,
	findItemByName,
	updateItem
} from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import {
	archiveRecipe,
	getRecipe,
	listRecipes,
	restoreRecipe,
	saveRecipe,
	toDraft
} from '../../src/lib/core/recipes/recipes';
import { newRecipeDraft, type RecipeDraft, type RecipeLineDraft } from '../../src/lib/recipe-draft';
import {
	addRecipeCategory,
	archiveRecipeCategory,
	listRecipeCategories
} from '../../src/lib/core/recipes/categories';
import { ingDraft, insertLot, insertSession, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

let db: CoreDb;
let flour: string;
let bags: string;

beforeEach(async () => {
	db = await openTestDb();
	flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	await recordOpening(db, {
		itemId: flour,
		qtyBase: 2267.96,
		unitCostCents: 499 / 2267.96,
		occurredAt: Date.now() - 1000,
		userId: null
	});
	bags = (
		await createItem(db, {
			name: 'Bags',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await recordOpening(db, {
		itemId: bags,
		qtyBase: 100,
		unitCostCents: 5,
		occurredAt: Date.now() - 1000,
		userId: null
	});
});

const ing = (over: Partial<Extract<RecipeLineDraft, { kind: 'ingredient' }>> = {}) =>
	ingDraft(flour, over);
const draft = (over: Partial<RecipeDraft> = {}): RecipeDraft =>
	recipeDraft({ lines: [ing()], ...over });
const step = (text: string, stage = 's1') => ({ key: 'st' + Math.random(), stage, text });
const raw = () => (db as unknown as { $client: import('better-sqlite3').Database }).$client;

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}
const get = async (id: string) => (await getRecipe(db, id))!;

describe('saveRecipe', () => {
	it('saves containers and lines and costs them', async () => {
		const id = await saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry mix', stage: 's1' }],
				lines: [
					ing({ container: 'c1' }),
					{
						key: 'x',
						kind: 'extra',
						description: 'Oven gas',
						cost: '0.50',
						per: 'batch',
						stage: 's1'
					}
				]
			})
		);
		const r = await get(id);
		expect(r.containers).toMatchObject([{ number: 1, name: 'Dry mix' }]);
		const line = r.lines[0];
		expect(line.kind).toBe('ingredient');
		if (line.kind !== 'extra') expect(line.containerId).toBe(r.containers[0].id);
		expect(r.cost.batchCents).toBeCloseTo(500 * (499 / 2267.96) + 50, 2);
		expect(r.cost.missingCost).toBe(false);
	});

	it('a during-baking ingredient has no container', async () => {
		const r = await get(await saveRecipe(db, draft()));
		const line = r.lines[0];
		expect(line.kind === 'ingredient' && line.containerId).toBeNull();
	});

	it('saves a fraction amount: 1/2 cup is qty 0.5', async () => {
		const r = await get(
			await saveRecipe(db, draft({ lines: [ing({ amount: '1/2', unit: 'cup' })] }))
		);
		expect(r.lines[0]).toMatchObject({ qty: 0.5, unit: 'cup' });
	});

	it('saves a fraction amount: 1 1/2 cup is qty 1.5', async () => {
		const r = await get(
			await saveRecipe(db, draft({ lines: [ing({ amount: '1 1/2', unit: 'cup' })] }))
		);
		expect(r.lines[0]).toMatchObject({ qty: 1.5 });
	});

	it('saves a unit the item cannot convert to yet, with a warning', async () => {
		const r = await get(
			await saveRecipe(db, draft({ lines: [ing({ amount: '2', unit: 'cup' })] }))
		);
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line).toMatchObject({ qty: 2, unit: 'cup', qtyBase: null });
		expect(line.warning).toMatch(/^Flour: Add how much 1 cup weighs/);
		expect(r.warnings).toHaveLength(1);
		expect(r.warnings[0].kind).toBe('conversion');
		expect(r.cost.missingCost).toBe(true);
	});

	it('adding a cup weight later fixes the recipe', async () => {
		const id = await saveRecipe(db, draft({ lines: [ing({ amount: '2', unit: 'cup' })] }));
		await updateItem(db, flour, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			gramsPerMl: 120 / 236.5882365
		});
		const r = await get(id);
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line.qtyBase).toBeCloseTo(240, 6);
		expect(line.warning).toBeNull();
		expect(r.warnings).toEqual([]);
		expect(r.cost.missingCost).toBe(false);
	});

	it('creates a new ingredient from the recipe', async () => {
		const id = await saveRecipe(
			db,
			draft({
				lines: [ing({ itemId: '', newItem: { name: 'Vanilla' }, amount: '1', unit: 'tsp' })]
			})
		);
		const vanilla = (await findItemByName(db, 'Vanilla'))!;
		expect(vanilla).toMatchObject({ kind: 'ingredient', dimension: 'volume', displayUnit: 'tsp' });
		const r = await get(id);
		const line = r.lines[0];
		if (line.kind === 'extra') throw new Error('expected an item line');
		expect(line.itemId).toBe(vanilla.id);
		expect(r.warnings.map((w) => w.message)).toContain('Short on Vanilla: need 1 tsp, have 0 tsp');

		const id2 = await saveRecipe(
			db,
			draft({
				name: 'Other',
				lines: [
					ing({ itemId: '', newItem: { name: 'Almond extract' }, amount: '1', unit: 'tsp' }),
					ing({ itemId: '', newItem: { name: ' almond  EXTRACT' }, amount: '2', unit: 'tsp' })
				]
			})
		);
		const a = (await get(id2)).lines;
		expect(a[0].kind !== 'extra' && a[0].itemId).toBe(a[1].kind !== 'extra' && a[1].itemId);
	});

	it('a new item name that matches an existing item uses it', async () => {
		const id = await saveRecipe(
			db,
			draft({ lines: [ing({ itemId: '', newItem: { name: ' flour ' } })] })
		);
		const line = (await get(id)).lines[0];
		expect(line.kind !== 'extra' && line.itemId).toBe(flour);
		await archiveItem(db, flour);
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(
						db,
						draft({ name: 'B', lines: [ing({ itemId: '', newItem: { name: 'Flour' } })] })
					)
			)
		).toEqual({ 'lines.0.item': ARCHIVED_NAME });
	});

	it('short stock gives a warning but saves', async () => {
		const r = await get(await saveRecipe(db, draft({ lines: [ing({ amount: '3000' })] })));
		expect(r.warnings.map((w) => w.message)).toEqual([
			'Short on Flour: need 3000 g, have 2267.96 g'
		]);
	});

	it('editing replaces lines and containers', async () => {
		const id = await saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry', stage: 's1' }],
				lines: [ing({ container: 'c1' }), ing({ amount: '5' })]
			})
		);
		await saveRecipe(
			db,
			draft({
				name: 'Cookies v2',
				yieldCount: '6',
				steps: [step('Mix.'), step(''), step('  Bake  ')],
				containers: [
					{ key: 'a', name: 'Wet', stage: 's1' },
					{ key: 'b', name: 'Dry', stage: 's1' }
				],
				lines: [ing({ amount: '100', container: 'b' })]
			}),
			id
		);
		const r = await get(id);
		expect(r.name).toBe('Cookies v2');
		expect(r.yieldCount).toBe(6);
		expect(r.containers.map((c) => [c.number, c.name])).toEqual([
			[1, 'Wet'],
			[2, 'Dry']
		]);
		expect(r.lines).toHaveLength(1);
		expect(r.steps.map((x) => x.text)).toEqual(['Mix.', 'Bake']);
		expect(await listRecipes(db)).toHaveLength(1);
		const d = toDraft(r);
		expect(d).toMatchObject({ name: 'Cookies v2', yieldCount: '6' });
		expect(d.containers.map((c) => c.name)).toEqual(['Wet', 'Dry']);
		const l = d.lines[0];
		expect(l.kind === 'ingredient' && l.container).toBe(d.containers[1].key);
		// the draft saves back unchanged
		await saveRecipe(db, d, id);
		expect((await get(id)).cost.batchCents).toBeCloseTo(100 * (499 / 2267.96), 6);
	});

	it('archived items still cost and are marked', async () => {
		const id = await saveRecipe(db, draft());
		const before = (await get(id)).cost.batchCents;
		await archiveItem(db, flour);
		const r = await get(id);
		const line = r.lines[0];
		expect(line.kind !== 'extra' && line.itemArchived).toBe(true);
		expect(r.cost.batchCents).toBe(before);
	});

	it('an ingredient with no cost sets missingCost', async () => {
		const sugar = await createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		const r = await get(await saveRecipe(db, draft({ lines: [ing({ itemId: sugar.id })] })));
		const line = r.lines[0];
		expect(line.kind !== 'extra' && line.hasCost).toBe(false);
		expect(r.cost.missingCost).toBe(true);
	});

	it('drops empty lines', async () => {
		const r = await get(
			await saveRecipe(
				db,
				draft({
					lines: [
						ing({ itemId: '', amount: '' }),
						{ key: 'x', kind: 'extra', description: '', cost: '', per: 'batch', stage: 's1' },
						ing()
					]
				})
			)
		);
		expect(r.lines).toHaveLength(1);
	});

	it('refuses a packaging item on an ingredient line', async () => {
		expect(
			await fieldsOf(
				async () => await saveRecipe(db, draft({ lines: [ing({ itemId: bags, unit: 'each' })] }))
			)
		).toEqual({
			'lines.0.item': 'Choose an item'
		});
	});

	it('validates fields and writes nothing on error', async () => {
		await saveRecipe(db, draft());
		const f = await fieldsOf(
			async () =>
				await saveRecipe(db, {
					...draft({ name: 'cookies', yieldCount: '0' }),
					containers: [{ key: 'c', name: ' ', stage: 's1' }],
					lines: [
						ing({ itemId: '' }),
						ing({ amount: '0' }),
						ing({ unit: 'bushel' }),
						ing({ container: 'zzz' }),
						ing({ itemId: '', newItem: { name: ' ' } }),
						ing({ amount: 'abc' }),
						{ key: 'x', kind: 'extra', description: '', cost: '1', per: 'batch', stage: 's1' },
						{ key: 'y', kind: 'extra', description: 'Gas', cost: '-1', per: 'batch', stage: 's1' },
						ing({ stage: 'nope' })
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
			'lines.7.cost': 'Cost must be 0 or more',
			'lines.8.stage': 'Choose a stage'
		});
		expect(await listRecipes(db)).toHaveLength(1);
		expect(await fieldsOf(async () => await saveRecipe(db, draft({ name: ' ' })))).toEqual({
			name: 'Enter a name'
		});
		expect(
			await fieldsOf(async () => await saveRecipe(db, draft({ yieldCount: '10001' })))
		).toHaveProperty('yieldCount');
		expect(
			await fieldsOf(async () => await saveRecipe(db, draft({ yieldCount: '1.5' })))
		).toHaveProperty('yieldCount');
	});

	it('keys errors by the original line index after a blank row', async () => {
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(
						db,
						draft({ lines: [ing({ itemId: '', amount: '' }), ing({ amount: '0' })] })
					)
			)
		).toEqual({ 'lines.1.amount': 'Amount must be greater than 0' });
	});

	it('an archived recipe name gets the archived message', async () => {
		await archiveRecipe(db, await saveRecipe(db, draft()));
		expect(await fieldsOf(async () => await saveRecipe(db, draft()))).toEqual({
			name: 'An archived recipe has this name - restore it from Archived'
		});
	});

	it('archives and restores, listing only active by default', async () => {
		const id = await saveRecipe(db, draft());
		await archiveRecipe(db, id);
		expect((await get(id)).archived).toBe(true);
		expect(await listRecipes(db)).toEqual([]);
		expect(await listRecipes(db, { includeArchived: true })).toHaveLength(1);
		await restoreRecipe(db, id);
		expect(await listRecipes(db)).toHaveLength(1);
	});
});

describe('recipe stages', () => {
	const doughStage = (over: Partial<ReturnType<typeof stageDraft>> = {}) =>
		stageDraft({
			key: 'dough',
			name: 'Bulk dough',
			unit: 'mass',
			amountPerBatch: '600',
			amountUnit: 'g',
			...over
		});
	const twoStages = (over: Partial<RecipeDraft> = {}) =>
		draft({
			yieldCount: '48',
			stages: [doughStage(), stageDraft({ name: 'Bake' })],
			lines: [ing({ stage: 'dough' })],
			...over
		});
	const outputOf = async (id: string, i: number) => {
		const item = (await get(id)).stages[i].outputItem;
		return item ? (await findItemByName(db, item.name))! : null;
	};

	it('a new recipe has one Finished stage named Make', async () => {
		const d = newRecipeDraft();
		expect(d.stages).toHaveLength(1);
		expect(d.stages[0]).toMatchObject({ name: 'Make', stores: true, unit: 'count' });
		const id = await saveRecipe(db, {
			...d,
			name: 'Cookies',
			yieldCount: '12',
			lines: [ing({ stage: d.stages[0].key })]
		});
		const r = await get(id);
		expect(r.stages).toHaveLength(1);
		expect(r.stages[0]).toMatchObject({
			position: 0,
			name: 'Make',
			stores: true,
			finished: true,
			unitKind: 'count',
			basePerBatch: 12
		});
		expect(r.stages[0].outputItem?.name).toBe('Cookies');
		expect(r.lines[0].kind === 'ingredient' && r.lines[0].stageId).toBe(r.stages[0].id);
	});

	it('the last stage always stores', async () => {
		const r = await get(await saveRecipe(db, draft({ stages: [stageDraft({ stores: false })] })));
		expect(r.stages[0].stores).toBe(true);
		expect(r.stages[0].outputItem?.name).toBe('Cookies');
	});

	it('a storing stage creates a made item with basePerBatch', async () => {
		const id = await saveRecipe(db, twoStages());
		const dough = (await outputOf(id, 0))!;
		expect(dough).toMatchObject({
			kind: 'made',
			dimension: 'mass',
			displayUnit: 'g',
			basePerBatch: 600,
			producingStageId: (await get(id)).stages[0].id
		});
		const cookies = (await outputOf(id, 1))!;
		expect(cookies).toMatchObject({ kind: 'made', dimension: 'count', basePerBatch: 48 });
		const r = await get(id);
		expect(r.stages.map((s) => s.basePerBatch)).toEqual([600, 48]);
		expect(r.stages.map((s) => s.finished)).toEqual([false, true]);
	});

	it('converts the amount per batch to base units and batch stages to 1', async () => {
		const id = await saveRecipe(
			db,
			twoStages({
				stages: [
					doughStage({ amountPerBatch: '1.5', amountUnit: 'kg' }),
					stageDraft({ key: 'b', name: 'Balls', unit: 'batch' }),
					stageDraft({ key: 'f', name: 'Bake', countLabel: 'cookie' })
				]
			})
		);
		expect((await outputOf(id, 0))!.basePerBatch).toBe(1500);
		expect(await outputOf(id, 1)).toMatchObject({ dimension: 'batch', basePerBatch: 1 });
		expect(await outputOf(id, 2)).toMatchObject({ dimension: 'count', countLabel: 'cookie' });
		expect(toDraft(await get(id)).stages[0]).toMatchObject({
			amountPerBatch: '1.5',
			amountUnit: 'kg'
		});
	});

	it('default output names use a hyphen', async () => {
		const id = await saveRecipe(db, twoStages());
		expect((await get(id)).stages.map((s) => s.outputItem?.name)).toEqual([
			'Cookies - Bulk dough',
			'Cookies'
		]);
		const named = await saveRecipe(
			db,
			twoStages({
				name: 'Brownies',
				stages: [doughStage({ outputName: ' Brownie batter ' }), stageDraft({ name: 'Bake' })]
			})
		);
		expect((await get(named)).stages[0].outputItem?.name).toBe('Brownie batter');
	});

	it('refuses an output name that a bought item or another stage has', async () => {
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(
						db,
						twoStages({ stages: [doughStage({ outputName: 'flour' }), stageDraft()] })
					)
			)
		).toEqual({ 'stages.0.outputName': 'An item already has this name' });
		await saveRecipe(db, twoStages());
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(
						db,
						twoStages({
							name: 'Other',
							stages: [doughStage({ outputName: 'Cookies - Bulk dough' }), stageDraft()]
						})
					)
			)
		).toEqual({ 'stages.0.outputName': 'An item already has this name' });
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(
						db,
						twoStages({
							name: 'Third',
							stages: [doughStage({ outputName: 'Same' }), stageDraft({ outputName: 'same' })]
						})
					)
			)
		).toEqual({ 'stages.1.outputName': 'An item already has this name' });
	});

	it('names each stage and needs one', async () => {
		expect(
			await fieldsOf(
				async () =>
					await saveRecipe(db, twoStages({ stages: [doughStage({ name: ' ' }), stageDraft()] }))
			)
		).toEqual({
			'stages.0.name': 'Name each stage'
		});
		expect(
			await fieldsOf(async () => await saveRecipe(db, draft({ stages: [], lines: [] })))
		).toHaveProperty('stages');
	});

	it('saves a mass stage with no amount per batch, with a warning', async () => {
		const id = await saveRecipe(
			db,
			twoStages({ stages: [doughStage({ amountPerBatch: '' }), stageDraft()] })
		);
		expect(await outputOf(id, 0)).toMatchObject({ dimension: 'mass', basePerBatch: null });
		expect((await get(id)).warnings.map((w) => w.message)).toContain(
			'Bulk dough: add how much one batch makes'
		);
	});

	it('a container sets the stage of its lines', async () => {
		const id = await saveRecipe(
			db,
			twoStages({
				containers: [{ key: 'c1', name: 'Dry', stage: 'dough' }],
				lines: [ing({ stage: 's1', container: 'c1' })]
			})
		);
		const r = await get(id);
		expect(r.containers[0].stageId).toBe(r.stages[0].id);
		expect(r.lines[0].kind === 'ingredient' && r.lines[0].stageId).toBe(r.stages[0].id);
	});

	it('a stage that stops storing keeps its item, unlinked', async () => {
		const id = await saveRecipe(db, twoStages());
		const d = toDraft(await get(id));
		const dough = (await outputOf(id, 0))!;
		d.stages[0].stores = false;
		await saveRecipe(db, d, id);
		const r = await get(id);
		expect(r.stages[0]).toMatchObject({ stores: false, outputItem: null });
		const after = (await findItemByName(db, dough.name))!;
		expect(after).toMatchObject({ id: dough.id, archived: false, producingStageId: null });
		// Storing again picks the same item back up.
		d.stages[0].stores = true;
		await saveRecipe(db, d, id);
		expect((await get(id)).stages[0].outputItem?.id).toBe(dough.id);
	});

	it('a line can use a made item, which links its recipe', async () => {
		const icing = await saveRecipe(
			db,
			draft({ name: 'Royal icing', stages: [stageDraft({ unit: 'mass', amountPerBatch: '600' })] })
		);
		const icingItem = (await get(icing)).stages[0].outputItem!;
		const id = await saveRecipe(
			db,
			draft({ lines: [ing({ itemId: icingItem.id, amount: '200', unit: 'g' })] })
		);
		const line = (await get(id)).lines[0];
		expect(line.kind === 'ingredient' && line.link).toEqual({
			recipeId: icing,
			recipeName: 'Royal icing',
			stageId: (await get(icing)).stages[0].id
		});
		expect(line.kind === 'ingredient' && line.qtyBase).toBe(200);
		// Flour at 499/2267.96 per g: icing costs 500 g of it per 600 g batch.
		expect((await get(id)).cost.batchCents).toBeCloseTo(200 * ((500 * (499 / 2267.96)) / 600), 6);
	});

	it('refuses a link that loops', async () => {
		const b = await saveRecipe(db, draft({ name: 'B' }));
		const bItem = (await get(b)).stages[0].outputItem!.id;
		const a = await saveRecipe(
			db,
			draft({ name: 'A', lines: [ing({ itemId: bItem, amount: '1', unit: 'each' })] })
		);
		const aItem = (await get(a)).stages[0].outputItem!.id;
		const d = toDraft(await get(b));
		d.lines.push(ing({ itemId: aItem, amount: '1', unit: 'each', stage: d.stages[0].key }));
		expect(await fieldsOf(async () => await saveRecipe(db, d, b))).toEqual({
			'lines.1.item': 'This would make the recipe use itself'
		});
		// Its own output is a loop too.
		const own = toDraft(await get(a));
		own.lines.push(ing({ itemId: aItem, amount: '1', unit: 'each', stage: own.stages[0].key }));
		expect(await fieldsOf(async () => await saveRecipe(db, own, a))).toEqual({
			'lines.1.item': 'This would make the recipe use itself'
		});
	});

	it('warns, not errors, when a stage with open lots changes unit', async () => {
		const id = await saveRecipe(db, twoStages());
		const dough = (await outputOf(id, 0))!;
		await insertLot(db, dough.id);
		await insertLot(db, dough.id);
		await insertLot(db, dough.id, { status: 'closed', remainingBase: 0 });
		await insertLot(db, dough.id, { voidedAt: Date.now(), voidReason: 'oops' });
		expect((await get(id)).stages[0].openLots).toBe(2);
		expect((await get(id)).warnings.filter((w) => w.kind === 'lots')).toEqual([]);

		const d = toDraft(await get(id));
		d.stages[0].unit = 'batch';
		await saveRecipe(db, d, id);
		const r = await get(id);
		expect(r.stages[0].unitKind).toBe('batch');
		// The item keeps the setup its lots were made under.
		expect(await findItemByName(db, dough.name)).toMatchObject({
			dimension: 'mass',
			basePerBatch: 600
		});
		expect(r.warnings.map((w) => w.message)).toContain(
			'2 lots of Cookies - Bulk dough are still stored under the old setup'
		);
	});

	it('warns when a stage with open lots stops storing', async () => {
		const id = await saveRecipe(db, twoStages());
		const dough = (await outputOf(id, 0))!;
		await insertLot(db, dough.id, { sessionId: await insertSession(db, id) });
		const d = toDraft(await get(id));
		d.stages[0].stores = false;
		await saveRecipe(db, d, id);
		expect((await get(id)).warnings.map((w) => w.message)).toContain(
			'1 lot of Cookies - Bulk dough is still stored under the old setup'
		);
	});

	it('round-trips stages, steps and containers through toDraft', async () => {
		const id = await saveRecipe(
			db,
			twoStages({
				stages: [
					stageDraft({ key: 'prep', name: 'Prep', stores: true, kit: true, unit: 'batch' }),
					doughStage({ stores: false }),
					stageDraft({
						key: 'bake',
						name: 'Bake',
						countLabel: 'cookie',
						outputName: 'Sugar cookie'
					})
				],
				containers: [{ key: 'c1', name: 'Dry mix', stage: 'prep' }],
				lines: [
					ing({ container: 'c1' }),
					ing({ amount: '5', stage: 'dough' }),
					{ key: 'x', kind: 'extra', description: 'Gas', cost: '0.40', per: 'batch', stage: 'bake' }
				],
				steps: [step('Measure', 'prep'), step('Mix', 'dough'), step('Bake 10 min', 'bake')]
			})
		);
		const before = await get(id);
		const d = toDraft(before);
		expect(d.stages.map((s) => [s.name, s.stores, s.kit, s.unit])).toEqual([
			['Prep', true, true, 'batch'],
			['Bulk dough', false, false, 'mass'],
			['Bake', true, false, 'count']
		]);
		expect(d.stages[2]).toMatchObject({ countLabel: 'cookie', outputName: 'Sugar cookie' });
		expect(d.stages[1]).toMatchObject({ amountPerBatch: '600', amountUnit: 'g' });
		expect(d.containers).toEqual([{ key: 'container-1', name: 'Dry mix', stage: d.stages[0].key }]);
		expect(d.steps.map((s) => [s.stage, s.text])).toEqual([
			[d.stages[0].key, 'Measure'],
			[d.stages[1].key, 'Mix'],
			[d.stages[2].key, 'Bake 10 min']
		]);
		expect(d.lines.map((l) => l.stage)).toEqual(d.stages.map((s) => s.key));

		await saveRecipe(db, d, id);
		const after = await get(id);
		const shape = (r: typeof before) => ({
			stages: r.stages.map(
				({ id: sid, name, stores, kit, unitKind, basePerBatch, outputItem }) => ({
					sid,
					name,
					stores,
					kit,
					unitKind,
					basePerBatch,
					outputItem
				})
			),
			steps: r.steps,
			lines: r.lines.map((l) => l.stageId),
			cost: r.cost.batchCents
		});
		expect(shape(after)).toEqual(shape(before));
		expect(toDraft(after)).toEqual(d);
	});
});

describe('recipe category', () => {
	const get = async (id: string) => (await getRecipe(db, id))!;

	it('saves an existing category', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ categoryId: cat.id }));
		expect((await get(id)).category?.name).toBe('Cookies');
	});

	it('creates a new category from newCategory and puts it last', async () => {
		await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ newCategory: ' Breads ' }));
		expect((await get(id)).category?.name).toBe('Breads');
		expect((await listRecipeCategories(db)).at(-1)?.name).toBe('Breads');
	});

	it('newCategory matching an active category reuses it', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ newCategory: 'cookies' }));
		expect((await get(id)).category?.id).toBe(cat.id);
		expect(await listRecipeCategories(db)).toHaveLength(1);
	});

	it('newCategory matching an archived category restores and uses it', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		await archiveRecipeCategory(db, cat.id);
		const id = await saveRecipe(db, draft({ newCategory: 'Cookies' }));
		expect((await get(id)).category).toEqual({ id: cat.id, name: 'Cookies', archived: false });
	});

	it('a duplicate category created mid-save is reported on the category field', async () => {
		// Stand-in for a race: the category appears after the name check, before the insert.
		await db.run(
			sql`create trigger race after insert on items begin insert into recipe_categories (id, name, name_key, sort_order, created_at) values ('r', 'Pastry', 'pastry', 1, 0); end`
		);
		const fields = await fieldsOf(
			async () =>
				await saveRecipe(
					db,
					draft({
						newCategory: 'Pastry',
						lines: [ing({ itemId: '', newItem: { name: 'Vanilla' }, amount: '1', unit: 'tsp' })]
					})
				)
		);
		expect(fields.category).toBe('A category with this name already exists');
		expect(fields.name).toBeUndefined();
	});

	it('refuses a new category name over 40 characters', async () => {
		const fields = await fieldsOf(
			async () => await saveRecipe(db, draft({ newCategory: 'x'.repeat(41) }))
		);
		expect(fields.category).toBe('Category name must be 1 to 40 characters');
	});

	it('keeps an archived current category when saved untouched', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ categoryId: cat.id }));
		await archiveRecipeCategory(db, cat.id);
		await saveRecipe(db, toDraft(await get(id)), id);
		expect((await get(id)).category).toEqual({ id: cat.id, name: 'Cookies', archived: true });
	});

	it("refuses an archived category that is not the recipe's own", async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		await archiveRecipeCategory(db, cat.id);
		const fields = await fieldsOf(async () => await saveRecipe(db, draft({ categoryId: cat.id })));
		expect(fields.category).toBe('Choose a category');
	});

	it('missing categoryId on edit keeps the category', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ categoryId: cat.id }));
		const old = { ...draft() } as Partial<RecipeDraft>;
		delete old.categoryId;
		delete old.newCategory;
		await saveRecipe(db, old as RecipeDraft, id);
		expect((await get(id)).category?.name).toBe('Cookies');
	});

	it('no category saves null', async () => {
		const cat = await addRecipeCategory(db, 'Cookies');
		const id = await saveRecipe(db, draft({ categoryId: cat.id }));
		await saveRecipe(db, draft({ categoryId: '' }), id);
		expect((await get(id)).category).toBeNull();
	});
});
