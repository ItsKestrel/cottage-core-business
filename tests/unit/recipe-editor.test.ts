import { ValidationError } from '../../src/lib/core/errors';
import { createItem, findItemByName } from '../../src/lib/core/inventory/items';
import { editorData } from '../../src/lib/core/recipes/editor';
import { getRecipe, newItemFactor, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { densityFromCupGrams } from '../../src/lib/units';
import { ingDraft, recipeDraft } from './recipe-fixtures';
import {
	containerOptions,
	errorsByKey,
	stageInUse,
	stageOptions,
	unitTypeahead
} from '../../src/routes/(app)/recipes/RecipeEditor.svelte';
import {
	inUnit,
	plural,
	renumber,
	scaleStages,
	splitSteps,
	stageChipLabel,
	stageCount,
	type PreviewStage
} from '../../src/lib/recipe-stages';
import { openTestDb } from './helpers/db';

describe('recipe editor errorsByKey', () => {
	it('puts an error after a skipped blank line on its own line', () => {
		// The server drops the blank line 1 but keys errors by the index that was sent.
		const out = errorsByKey(
			{ 'lines.2.amount': 'Amount must be greater than 0', name: 'Enter a name' },
			'lines',
			['a', 'blank', 'c']
		);
		expect(out).toEqual({ c: { amount: 'Amount must be greater than 0' } });
	});

	it('maps container errors by prefix and ignores unknown indexes', () => {
		const out = errorsByKey(
			{ 'containers.1.name': 'Name each container', 'containers.5.name': 'x', 'lines.0.item': 'y' },
			'containers',
			['k1', 'k2']
		);
		expect(out).toEqual({ k2: { name: 'Name each container' } });
	});
});

describe('recipe editor containerOptions', () => {
	it('numbers each container, then no container, then a new one', () => {
		expect(
			containerOptions([
				{ key: 'a', name: 'Dry mix' },
				{ key: 'b', name: '  ' }
			])
		).toEqual([
			{ value: 'a', label: '1: Dry mix', number: 1 },
			{ value: 'b', label: '2', number: 2 },
			{ value: '', label: 'No container', kind: 'none' },
			{ value: '__new', label: 'New container...', kind: 'new' }
		]);
	});

	it('offers no container and a new one when there are no containers', () => {
		expect(containerOptions([]).map((o) => o.label)).toEqual(['No container', 'New container...']);
	});
});

describe('recipe editor unitTypeahead', () => {
	const units = [
		'g',
		'kg',
		'oz',
		'lb',
		'ml',
		'L',
		'tsp',
		'tbsp',
		'cup',
		'fl oz',
		'gal',
		'each'
	].map((label) => ({ id: label === 'fl oz' ? 'floz' : label.toLowerCase(), label }));

	it('prefers a unit whose label is exactly what was typed', () => {
		expect(unitTypeahead('g', units)).toBe('g');
		expect(unitTypeahead('L', units)).toBe('l');
		expect(unitTypeahead('lb', units)).toBe('lb');
	});

	it('otherwise picks the first unit that starts with it, ignoring case', () => {
		expect(unitTypeahead('ga', units)).toBe('gal');
		expect(unitTypeahead('TB', units)).toBe('tbsp');
		expect(unitTypeahead('fl', units)).toBe('floz');
		expect(unitTypeahead('c', units)).toBe('cup');
	});

	it('returns null when nothing matches', () => {
		expect(unitTypeahead('x', units)).toBeNull();
		expect(unitTypeahead('', units)).toBeNull();
	});
});

describe('recipe editor stage badge', () => {
	it('labels each stage by its number, then offers a new one', () => {
		const numbers = new Map([
			['a', 3],
			['b', 4]
		]);
		expect(
			stageOptions(
				[
					{ key: 'a', name: 'Roll & cut' },
					{ key: 'b', name: ' ' }
				],
				numbers
			)
		).toEqual([
			{ value: 'a', label: '3 Roll & cut', number: 3 },
			{ value: 'b', label: '4 Unnamed', number: 4 },
			{ value: '__new', label: 'New stage...', kind: 'new' }
		]);
	});

	it('chip text says whether the stage stores or is finished', () => {
		expect(stageChipLabel(1, 'Prep', false, false)).toBe('1 Prep');
		expect(stageChipLabel(3, 'Roll & cut', true, false)).toBe('3 Roll & cut · stores');
		expect(stageChipLabel(5, 'Decorate', true, true)).toBe('5 Decorate · finished');
	});
});

describe('recipe editor stageInUse', () => {
	const ing = (stage: string, amount: string, itemId = '') => ({
		key: `k${stage}${amount}`,
		kind: 'ingredient' as const,
		itemId,
		newName: '',
		amount,
		unit: 'g',
		container: '',
		stage
	});

	it('counts filled rows and steps, not blank ones', () => {
		expect(stageInUse('a', [ing('a', '')], [{ stage: 'a', text: '  ' }])).toBe(false);
		expect(stageInUse('a', [ing('a', '2')], [])).toBe(true);
		expect(stageInUse('a', [ing('a', '', 'flour')], [])).toBe(true);
		expect(stageInUse('a', [ing('b', '2')], [{ stage: 'a', text: 'Mix' }])).toBe(true);
		expect(
			stageInUse(
				'a',
				[
					{
						key: 'x',
						kind: 'extra',
						description: 'Gas',
						cost: '',
						per: 'batch',
						stage: 'a'
					}
				],
				[]
			)
		).toBe(true);
	});
});

describe('recipe stages: steps, units and the grouped preview', () => {
	it('splits pasted text into steps, dropping list numbers, bullets and blank lines', () => {
		expect(splitSteps('1. Cream butter\n2) Add flour\r\n\n  - Chill\n* Bake\n10. Cool')).toEqual([
			'Cream butter',
			'Add flour',
			'Chill',
			'Bake',
			'Cool'
		]);
		expect(splitSteps('One step')).toEqual(['One step']);
	});

	it('says what a stage is counted in', () => {
		expect(inUnit('batch')).toBe('in batches');
		expect(inUnit('cookie')).toBe('in cookies');
		expect(inUnit('g')).toBe('in g');
		expect(inUnit('cup')).toBe('in cup');
		expect(plural('loaf')).toBe('loafs');
		expect(plural('patty')).toBe('patties');
		expect(plural('box')).toBe('boxes');
		expect(plural('items')).toBe('items');
	});

	const line = (key: string, qty: number) => ({
		key,
		itemName: key,
		qty,
		amountText: String(qty),
		unitLabel: 'g',
		warning: null
	});
	const stage = (name: string, over: Partial<PreviewStage> = {}): PreviewStage => ({
		number: 0,
		name,
		stores: false,
		finished: false,
		output: null,
		containers: [],
		lines: [],
		steps: [],
		links: [],
		...over
	});

	it('numbers linked stages before the stage that uses them, and steps on across stages', () => {
		const dough = [stage('Prep', { steps: ['Sift'] }), stage('Mix', { steps: ['Cream', 'Beat'] })];
		const own = [
			stage('Roll', {
				steps: ['Roll'],
				links: [
					{
						lineKey: 'l',
						itemName: 'Dough',
						qty: 1,
						amountText: '1',
						unitLabel: 'batch',
						recipeId: 'r',
						recipeName: 'Dough',
						batches: 1,
						stages: dough
					}
				]
			}),
			stage('Bake', { steps: ['Bake'] })
		];
		expect(stageCount(dough)).toBe(2);
		expect(stageCount(own)).toBe(4);
		const out = renumber(own);
		expect(out.map((s) => [s.number, s.name, s.stepStart])).toEqual([
			[3, 'Roll', 4],
			[4, 'Bake', 5]
		]);
		expect(out[0].links[0].stages.map((s) => [s.number, s.name, s.stepStart])).toEqual([
			[1, 'Prep', 1],
			[2, 'Mix', 2]
		]);
	});

	it('leaves a link in a later stage unnumbered, inside its stage', () => {
		const icing = {
			lineKey: 'i',
			itemName: 'Royal icing',
			qty: 200,
			amountText: '200',
			unitLabel: 'g',
			recipeId: 'r',
			recipeName: 'Royal icing',
			batches: 1 / 3,
			stages: [stage('Mix', { steps: ['Whip'] })]
		};
		const own = [stage('Bake', { steps: ['Bake'] }), stage('Decorate', { links: [icing] })];
		expect(stageCount(own)).toBe(2);
		const out = renumber(own);
		expect(out.map((s) => s.number)).toEqual([1, 2]);
		expect(out[1].links[0].stages.map((s) => [s.number, s.stepStart])).toEqual([[null, 1]]);
	});

	it('scales a linked preview, its containers and nested links', () => {
		const inner = [stage('Icing', { lines: [line('sugar', 300)] })];
		const out = scaleStages(
			[
				stage('Prep', {
					lines: [line('flour', 500)],
					containers: [{ number: 1, name: 'Dry', lines: [line('salt', 3)] }],
					links: [
						{
							lineKey: 'l',
							itemName: 'Icing',
							qty: 200,
							amountText: '200',
							unitLabel: 'g',
							recipeId: 'r',
							recipeName: 'Icing',
							batches: 1 / 3,
							stages: inner
						}
					]
				})
			],
			0.5
		);
		expect(out[0].lines[0]).toMatchObject({ qty: 250, amountText: '250' });
		expect(out[0].containers[0].lines[0]).toMatchObject({ qty: 1.5, amountText: '1.5' });
		expect(out[0].links[0]).toMatchObject({ qty: 100, amountText: '100' });
		expect(out[0].links[0].batches).toBeCloseTo(1 / 6, 9);
		expect(out[0].links[0].stages[0].lines[0]).toMatchObject({ qty: 150, amountText: '150' });
	});
});

describe('newItemFactor', () => {
	it('a volume unit bought by weight: grams per unit becomes grams per ml', () => {
		expect(newItemFactor('tsp', 'mass', 2).gramsPerMl).toBeCloseTo(0.40576, 4);
	});
	it('a mass unit bought by volume: grams are per cup', () => {
		expect(newItemFactor('g', 'volume', 120).gramsPerMl).toBe(densityFromCupGrams(120));
	});
	it('a count unit bought by weight: grams per unit becomes grams per each', () => {
		expect(newItemFactor('dozen', 'mass', 600).gramsPerEach).toBe(50);
	});
	it('a mass unit bought by count: grams are per each', () => {
		expect(newItemFactor('g', 'count', 40).gramsPerEach).toBe(40);
	});
	it('count and volume, or the same dimension, need no factor', () => {
		const none = { gramsPerMl: null, gramsPerEach: null };
		expect(newItemFactor('each', 'volume', 5)).toEqual(none);
		expect(newItemFactor('tsp', 'volume', 5)).toEqual(none);
		expect(newItemFactor('tsp', 'mass', null)).toEqual(none);
	});
});

describe('saving a recipe with a new ingredient and how it is bought', () => {
	const line = (newItem: { name: string; buyAs?: 'count' | 'mass' | 'volume'; grams?: string }) =>
		ingDraft('', { newItem, amount: '2', unit: 'tsp' });

	it('buys by weight with a weight per tsp: the item is mass and the line converts', async () => {
		const db = await openTestDb();
		const id = await saveRecipe(
			db,
			recipeDraft({ lines: [line({ name: 'Cardamom', buyAs: 'mass', grams: '2' })] })
		);
		const item = (await findItemByName(db, 'Cardamom'))!;
		expect(item).toMatchObject({ dimension: 'mass', displayUnit: 'g' });
		expect(item.gramsPerMl).toBeCloseTo(0.40576, 4);
		const l = (await getRecipe(db, id))!.lines[0];
		if (l.kind === 'extra') throw new Error('expected an item line');
		expect(l.qtyBase).toBeCloseTo(4, 3);
		expect(l.warning).toBeNull();
	});

	it('with no weight the item is still mass and the line saves', async () => {
		const db = await openTestDb();
		const id = await saveRecipe(
			db,
			recipeDraft({ lines: [line({ name: 'Cardamom', buyAs: 'mass', grams: '' })] })
		);
		expect(await findItemByName(db, 'Cardamom')).toMatchObject({
			dimension: 'mass',
			gramsPerMl: null
		});
		const l = (await getRecipe(db, id))!.lines[0];
		if (l.kind === 'extra') throw new Error('expected an item line');
		expect(l.qtyBase).toBeNull();
	});

	it('a weight that is not above 0 is an error on the line', async () => {
		const db = await openTestDb();
		try {
			await saveRecipe(
				db,
				recipeDraft({ lines: [line({ name: 'Cardamom', buyAs: 'mass', grams: '-1' })] })
			);
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields['lines.0.grams']).toBe('Must be greater than 0');
		}
	});

	it('a weight the editor never asked for is ignored: tsp bought each', async () => {
		const db = await openTestDb();
		await saveRecipe(
			db,
			recipeDraft({ lines: [line({ name: 'Cloves', buyAs: 'count', grams: '0' })] })
		);
		expect(await findItemByName(db, 'Cloves')).toMatchObject({
			dimension: 'count',
			gramsPerMl: null,
			gramsPerEach: null
		});
	});

	it('a batch unit for a new item asks for a real unit', async () => {
		const db = await openTestDb();
		try {
			await saveRecipe(
				db,
				recipeDraft({ lines: [ingDraft('', { newItem: { name: 'Glaze' }, unit: 'batch' })] })
			);
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields['lines.0.unit']).toBe(
				'Pick a weight, volume or count unit for a new item'
			);
		}
	});

	it('with no buyAs the recipe unit decides, as before', async () => {
		const db = await openTestDb();
		await saveRecipe(db, recipeDraft({ lines: [line({ name: 'Vanilla' })] }));
		expect(await findItemByName(db, 'Vanilla')).toMatchObject({
			dimension: 'volume',
			displayUnit: 'tsp'
		});
	});
});

describe('editorData item switches', () => {
	it('tells the editor which items are untracked, so it gives them no short warning', async () => {
		const db = await openTestDb();
		const water = (
			await createItem(db, {
				name: 'Tap water',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g',
				untracked: true,
				noCost: true
			})
		).id;
		const item = (await editorData(db)).items.find((i) => i.id === water)!;
		expect(item).toMatchObject({ untracked: true, hasCost: true, centsPerBase: 0 });
	});
});
