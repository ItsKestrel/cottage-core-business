import { beforeEach, describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { recipeOutline } from '../../src/lib/core/recipes/outline';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

let db: CoreDb;
let flour: string;
let sugar: string;

beforeEach(async () => {
	db = await openTestDb();
	const mass = {
		kind: 'ingredient' as const,
		dimension: 'mass' as const,
		displayUnit: 'g' as const
	};
	flour = (await createItem(db, { name: 'Flour', ...mass })).id;
	sugar = (await createItem(db, { name: 'Sugar', ...mass })).id;
	for (const itemId of [flour, sugar])
		await recordOpening(db, {
			itemId,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: Date.now() - 1000,
			userId: null
		});
});

const outputOf = async (id: string) => (await getRecipe(db, id))!.stages.at(-1)!.outputItem!.id;

async function sugarCookieDough() {
	return await saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookie dough',
			stages: [
				stageDraft({ key: 'prep', name: 'Prep', stores: false }),
				stageDraft({ key: 'mix', name: 'Mix dough', unit: 'batch' })
			],
			containers: [{ key: 'c1', name: 'Dry mix', stage: 'prep' }],
			lines: [
				ingDraft(flour, { amount: '500', container: 'c1' }),
				ingDraft(sugar, { amount: '200', stage: 'mix' })
			],
			steps: [{ key: 'a', stage: 'mix', text: 'Cream the butter and sugar' }]
		})
	);
}

async function cutouts() {
	const dough = await outputOf(await sugarCookieDough());
	return await saveRecipe(
		db,
		recipeDraft({
			name: 'Cutouts',
			yieldCount: '24',
			stages: [stageDraft({ key: 'roll', name: 'Roll & cut', countLabel: 'cookie' })],
			lines: [
				ingDraft(dough, { amount: '1', unit: 'batch', stage: 'roll' }),
				ingDraft(flour, { amount: '20', stage: 'roll' }),
				{
					key: 'x',
					kind: 'extra',
					description: 'Oven gas',
					cost: '0.40',
					per: 'batch',
					stage: 'roll'
				}
			],
			steps: [{ key: 'b', stage: 'roll', text: 'Roll and cut' }]
		})
	);
}

async function decorate() {
	const icing = await saveRecipe(
		db,
		recipeDraft({
			name: 'Royal icing',
			stages: [stageDraft({ unit: 'mass', amountPerBatch: '600', amountUnit: 'g' })],
			lines: [ingDraft(sugar, { amount: '300' })]
		})
	);
	return await saveRecipe(
		db,
		recipeDraft({
			name: 'Decorated cookies',
			stages: [stageDraft({ key: 'dec', name: 'Decorate' })],
			lines: [ingDraft(await outputOf(icing), { amount: '200', unit: 'g', stage: 'dec' })]
		})
	);
}

describe('recipeOutline', () => {
	it('numbers linked stages before the stage that uses them', async () => {
		const o = (await recipeOutline(db, await cutouts(), 1))!;
		expect(o).toMatchObject({ recipeName: 'Cutouts', batches: 1, yieldCount: 24 });
		expect(o.blocks.map((b) => [b.number, b.name])).toEqual([[3, 'Roll & cut']]);
		const roll = o.blocks[0];
		expect(roll).toMatchObject({ finished: true, stores: true, steps: ['Roll and cut'] });
		expect(roll.output).toMatchObject({ name: 'Cutouts', unitLabel: 'cookie' });
		expect(roll.expectedBase).toBe(24);
		expect(roll.lines.map((l) => [l.itemName, l.amountText, l.unitLabel])).toEqual([
			['Flour', '20', 'g']
		]);
		expect(roll.links).toHaveLength(1);
		const link = roll.links[0];
		expect(link).toMatchObject({
			itemName: 'Sugar cookie dough',
			amountText: '1',
			unitLabel: 'batch',
			recipeName: 'Sugar cookie dough',
			batches: 1
		});
		expect(link.stages.map((s) => [s.number, s.name])).toEqual([
			[1, 'Prep'],
			[2, 'Mix dough']
		]);
		expect(link.stages[0].containers).toEqual([
			{
				number: 1,
				name: 'Dry mix',
				lines: [expect.objectContaining({ itemName: 'Flour', amountText: '500', qtyBase: 500 })]
			}
		]);
		expect(link.stages[1].steps).toEqual(['Cream the butter and sugar']);
	});

	it('scales a linked recipe by the amount needed', async () => {
		const id = await decorate();
		const link = (await recipeOutline(db, id, 1))!.blocks[0].links[0];
		expect(link.batches).toBeCloseTo(1 / 3, 9);
		expect(link.stages[0].lines[0]).toMatchObject({ itemName: 'Sugar', amountText: '100' });
		expect(link.stages[0].expectedBase).toBeCloseTo(200, 9);
		const two = (await recipeOutline(db, id, 2))!.blocks[0].links[0];
		expect(two.batches).toBeCloseTo(2 / 3, 9);
		expect(two.amountText).toBe('400');
	});

	it('has no cost fields', async () => {
		const outline = (await recipeOutline(db, await cutouts(), 2))!;
		expect(JSON.stringify(outline)).not.toMatch(/cents|cost|price/i);
		expect(JSON.stringify(await recipeOutline(db, await decorate(), 1))).not.toMatch(
			/cents|cost|price/i
		);
	});

	it('does not number a link inside a later stage', async () => {
		const dough = await outputOf(await sugarCookieDough());
		const icing = await outputOf(
			await saveRecipe(
				db,
				recipeDraft({
					name: 'Royal icing',
					stages: [stageDraft({ unit: 'mass', amountPerBatch: '600', amountUnit: 'g' })],
					lines: [ingDraft(sugar, { amount: '300' })]
				})
			)
		);
		const id = await saveRecipe(
			db,
			recipeDraft({
				name: 'Cutouts',
				yieldCount: '30',
				stages: [
					stageDraft({ key: 'roll', name: 'Roll & cut', unit: 'count', countLabel: 'cookie' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' }),
					stageDraft({ key: 'dec', name: 'Decorate', countLabel: 'cookie' })
				],
				lines: [
					ingDraft(dough, { amount: '1', unit: 'batch', stage: 'roll' }),
					ingDraft(icing, { amount: '200', unit: 'g', stage: 'dec' })
				]
			})
		);
		const o = (await recipeOutline(db, id, 1))!;
		// The dough chain is 1-2; Royal icing sits inside Decorate and takes no numbers.
		expect(o.blocks.map((b) => [b.number, b.name])).toEqual([
			[3, 'Roll & cut'],
			[4, 'Bake'],
			[5, 'Decorate']
		]);
		expect(o.blocks[0].links[0].stages.map((s) => s.number)).toEqual([1, 2]);
		const inner = o.blocks[2].links[0];
		expect(inner).toMatchObject({ itemName: 'Royal icing', amountText: '200' });
		expect(inner.stages.map((s) => s.number)).toEqual([null]);
		expect(inner.stages[0].lines[0]).toMatchObject({ itemName: 'Sugar', amountText: '100' });
	});
});
