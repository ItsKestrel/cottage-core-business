import { createOwner } from '../../src/lib/server/users';
import { isRedirect } from '@sveltejs/kit';
import { createItem, getItem, listItems } from '../../src/lib/core/inventory/items';
import { saveRecipe } from '../../src/lib/core/recipes/recipes';
import { recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
import { actions as actionsItemPage } from '../../src/routes/(app)/inventory/[id]/page.backend';
import { actions, load } from '../../src/routes/(app)/inventory/[id]/edit/page.backend';
import { load as itemLoad } from '../../src/routes/(app)/inventory/[id]/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { QUINN, memoryFlash, testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;

let ownerId: string;
let itemId: string;
beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	itemId = (
		await createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		})
	).id;
});

/** What an action flashes, the next load reads. */
let flash = memoryFlash();
const act = (name: string, values: Record<string, string>, id = itemId) =>
	((actions as Record<string, unknown>)[name] as Fn)(
		testEvent({
			db,
			url: 'http://localhost/inventory/' + id,
			params: { id },
			user: { ...QUINN, id: ownerId },
			flash,
			formData: values
		})
	);
const page = async (query = '', id = itemId) =>
	(load as unknown as Fn)(
		testEvent({ db, params: { id }, url: 'http://localhost/inventory/' + id + query, flash })
	);
/** Purchases ordered by time need distinct millisecond timestamps. */
const tick = () => new Promise((r) => setTimeout(r, 3));
const opening = (over: Record<string, string> = {}) =>
	itemAct('opening', { qty: '10', unit: 'lb', cost: '0.80', ...over });
const saveValues = (over: Record<string, string> = {}) => ({
	name: 'Sugar',
	kind: 'ingredient',
	category: '',
	dimension: 'mass',
	displayUnit: 'lb',
	gramsPerCup: '',
	gramsPerEach: '',
	minimum: '',
	costWindow: '',
	...over
});
const itemAct = (name: string, values: Record<string, string>, id = itemId) =>
	((actionsItemPage as Record<string, unknown>)[name] as Fn)(
		testEvent({
			db,
			url: 'http://localhost/inventory/' + id,
			params: { id },
			user: { ...QUINN, id: ownerId },
			flash,
			formData: values
		})
	);
const itemPage = async (id = itemId) =>
	(itemLoad as unknown as Fn)(
		testEvent({ db, params: { id }, url: 'http://localhost/inventory/' + id, flash })
	);
const redirectOf = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		return e;
	}
	throw new Error('expected a redirect');
};

describe('made items', () => {
	it('editing a made item keeps basePerBatch and countLabel', async () => {
		const made = await createItem(db, {
			name: 'Cookies',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each',
			basePerBatch: 48,
			countLabel: 'cookie'
		});
		const r = await redirectOf(
			act(
				'save',
				saveValues({ name: 'Cookies', kind: 'made', dimension: 'count', displayUnit: 'each' }),
				made.id
			)
		);
		expect(isRedirect(r)).toBe(true);
		expect(await getItem(db, made.id)).toMatchObject({ basePerBatch: 48, countLabel: 'cookie' });
	});
});

describe('save', () => {
	it('redirects to the item page with saved=1', async () => {
		const r: any = await redirectOf(act('save', saveValues({ name: 'Sugar 2' })));
		expect(isRedirect(r)).toBe(true);
		expect(r.location).toBe(`/inventory/${itemId}?saved=1`);
		expect((await getItem(db, itemId))!.name).toBe('Sugar 2');
	});

	it('save with the cost window changes the average', async () => {
		await opening();
		await tick();
		await itemAct('setCost', { cost: '1.00' });
		const r: any = await redirectOf(act('save', saveValues({ costWindow: '1' })));
		expect(isRedirect(r)).toBe(true);
		expect(r.location).toBe(`/inventory/${itemId}?saved=1`);
		const d = await itemPage();
		const e = (await page()).edit;
		expect(d.item.costText).toBe('$1.00 / lb');
		expect(d.costExplanation).toBe('$1.00 / lb, average of the last purchase');
		expect(e.costWindow).toBe('1');
	});

	it('shows cost in every usable unit', async () => {
		await redirectOf(act('save', saveValues({ gramsPerCup: '125' })));
		await itemAct('opening', { qty: '10', unit: 'lb', cost: '0.80' });
		const d = { ...(await itemPage()), edit: (await page()).edit };
		expect(d.edit.gramsPerCup).toBe('125');
		const by = Object.fromEntries(d.costPerUnit.map((c: any) => [c.unit, c.text]));
		expect(by.cup).toBe('$0.22 / cup');
		expect(by.g).toBe('$0.0018 / g');
		expect(by.lb).toBe('$0.80 / lb');
	});

	it('refuses to change dimension after movements', async () => {
		await itemAct('opening', { qty: '10', unit: 'lb', cost: '0.80' });
		const r = await act('save', saveValues({ dimension: 'count', displayUnit: 'each' }));
		expect(r.status).toBe(400);
		expect(r.data.action).toBe('save');
		expect(r.data.fields).toHaveProperty('dimension');
	});

	it('Save refuses a dimension switch once a package exists (Change measure does it)', async () => {
		await itemAct('addPackage', { size: '5', unit: 'lb' });
		const r = await act('save', saveValues({ dimension: 'count', displayUnit: 'each' }));
		expect(r.status).toBe(400);
		expect(r.data.fields.dimension).toBe('Use Change measure to switch how this item is measured.');
	});

	it('rejects a bad density without saving anything', async () => {
		await redirectOf(act('save', saveValues({ gramsPerCup: '125' })));
		const r = await act('save', saveValues({ name: 'Renamed', gramsPerCup: 'abc', minimum: '5' }));
		expect(r.status).toBe(400);
		expect(r.data.fields).toHaveProperty('gramsPerCup');
		const item = (await getItem(db, itemId))!;
		expect(item.name).toBe('Sugar');
		expect(item.minimumBase).toBeNull();
		expect(item.gramsPerMl).not.toBeNull();
	});

	it('keeps the kind and dimension of a made item', async () => {
		await saveRecipe(
			db,
			recipeDraft({ name: 'Cookies', stages: [stageDraft({ countLabel: 'cookie' })] })
		);
		const m = (await listItems(db)).find((i) => i.kind === 'made')!;
		await redirectOf(
			act(
				'save',
				saveValues({ name: 'Cookies', kind: 'supply', dimension: 'mass', displayUnit: 'g' }),
				m.id
			)
		);
		expect(await getItem(db, m.id)).toMatchObject({ kind: 'made', dimension: 'count' });
	});
});

describe('archive and restore', () => {
	it('archives and restores the item, redirecting to its page', async () => {
		const a: any = await redirectOf(act('archive', {}));
		expect(a).toMatchObject({ status: 303, location: `/inventory/${itemId}` });
		expect((await itemPage()).item.archived).toBe(true);
		expect((await page()).item.archived).toBe(true);
		const r: any = await redirectOf(act('restore', {}));
		expect(r).toMatchObject({ status: 303, location: `/inventory/${itemId}` });
		expect((await page()).item.archived).toBe(false);
	});
});

describe('load', () => {
	it('404s for an unknown id', async () => {
		await expect(page('', 'nope')).rejects.toMatchObject({ status: 404 });
	});

	it('returns the item, made flag and edit data', async () => {
		const d = await page();
		expect(d.item).toEqual({
			id: itemId,
			name: 'Sugar',
			kind: 'ingredient',
			category: null,
			archived: false
		});
		expect(d.made).toBe(false);
		expect(d.edit).toMatchObject({ dimension: 'mass', displayUnit: 'lb' });
		expect(d.canChangeMeasure).toBe(true);
	});
});

describe('change measure', () => {
	let vanilla: string;
	beforeEach(async () => {
		flash = memoryFlash();
		vanilla = (
			await createItem(db, {
				name: 'Vanilla',
				kind: 'ingredient',
				dimension: 'volume',
				displayUnit: 'ml'
			})
		).id;
	});
	const stock = () =>
		(actionsItemPage.opening as unknown as Fn)(
			testEvent({
				db,
				url: 'http://localhost/inventory/' + vanilla,
				params: { id: vanilla },
				user: { ...QUINN, id: ownerId },
				flash,
				formData: { qty: '250', unit: 'ml', cost: '0.05' }
			})
		);
	const redirected = async (values: Record<string, string>, id = vanilla) =>
		(await redirectOf(act('changeMeasure', values, id))) as { status: number; location: string };

	it('with a weight, converts and says so', async () => {
		await stock();
		const r = await redirected({ dimension: 'mass', gramsPerCup: '208', gramsPerEach: '' });
		expect(r).toMatchObject({ status: 303, location: `/inventory/${vanilla}` });
		expect(await getItem(db, vanilla)).toMatchObject({ dimension: 'mass', displayUnit: 'g' });
		expect((await getItem(db, vanilla))!.needsCountAt).toBeNull();
		expect((await itemPage(vanilla)).measureFlash).toBe('Vanilla is now measured by weight');
		expect((await itemPage(vanilla)).measureFlash).toBeNull();
	});

	it('without a weight, asks for a recount', async () => {
		await stock();
		await redirected({ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' });
		const d = await itemPage(vanilla);
		expect(d.measureFlash).toBe('Vanilla is now measured by weight. Recount it when you can.');
		expect(d.item.needsCount).toBe(true);
		expect(d.item.onHandText).toBe('0 g');
	});

	it('previews what a switch does, and refuses an unchanged dimension', async () => {
		await stock();
		const r = await act(
			'measurePreview',
			{ dimension: 'mass', gramsPerCup: '208', gramsPerEach: '' },
			vanilla
		);
		expect(r.preview.converted).toBe(true);
		expect(r.preview.text).toMatch(/^Converts 250 ml on hand to /);
		const blank = await act(
			'measurePreview',
			{ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' },
			vanilla
		);
		expect(blank.preview.converted).toBe(false);
		const same = await act(
			'measurePreview',
			{ dimension: 'volume', gramsPerCup: '', gramsPerEach: '' },
			vanilla
		);
		expect(same.status).toBe(400);
	});

	it('refuses made items', async () => {
		const made = (
			await createItem(db, {
				name: 'Dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const r = await act(
			'changeMeasure',
			{ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' },
			made
		);
		expect(r.status).toBe(400);
		expect((await getItem(db, made))!.dimension).toBe('batch');
	});

	it('goes through the sheet only once there is stock or packages', async () => {
		expect((await page('', vanilla)).measureSheet).toBe(false);
		await stock();
		const d = await page('', vanilla);
		expect(d.measureSheet).toBe(true);
		expect(d.canChangeMeasure).toBe(true);
	});
});

describe('switches', () => {
	it('save posts the two switches', async () => {
		await redirectOf(act('save', saveValues({ noCost: 'on' })));
		expect(await getItem(db, itemId)).toMatchObject({ noCost: true, untracked: false });
		const e = (await page()).edit;
		expect(e).toMatchObject({ noCost: true, untracked: false });
	});

	it('the item page says No cost instead of a price', async () => {
		await itemAct('opening', { qty: '10', unit: 'lb', cost: '0.80' });
		await redirectOf(act('save', saveValues({ noCost: 'on' })));
		const d = await itemPage();
		expect(d.item.costText).toBe('No cost');
		expect(d.costExplanation).toBe('No cost: counts as $0 in every cost');
		expect(d.costPerUnit.every((c: any) => c.text === 'No cost')).toBe(true);
	});
});
