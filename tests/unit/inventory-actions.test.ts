import { isRedirect } from '@sveltejs/kit';
import { createOwner } from '../../src/lib/server/users';
import { archiveItem, getItem, listItems } from '../../src/lib/core/inventory/items';
import { knownBarcode } from '../../src/lib/core/inventory/barcodes';
import { updateSettings } from '../../src/lib/core/settings';
import { BAD_BARCODE } from '../../src/lib/barcodes';
import { recordDerivedMovement } from '../../src/lib/core/inventory/ledger';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/inventory/+page.server';
import {
	actions as newActions,
	load as newLoad
} from '../../src/routes/(app)/inventory/new/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;

function form(values: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return new Request('http://localhost/x', { method: 'POST', body: fd });
}

async function outcome(p: Promise<unknown>) {
	try {
		return { result: (await p) as any };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e as { status: number; location: string } };
		throw e;
	}
}

let ownerId: string;
beforeEach(async () => {
	db = openDb(':memory:');
	const owner = await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	ownerId = owner.id;
});

const create = (over: Record<string, string> = {}) =>
	outcome(
		(newActions.default as unknown as Fn)({
			request: form({
				name: 'Sugar',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb',
				minimum: '4',
				onHand: '10',
				cost: '0.80',
				...over
			}),
			locals: { user: { id: ownerId } }
		})
	);

const list = (query: string) =>
	(listLoad as unknown as Fn)({ url: new URL('http://localhost/inventory' + query) });

describe('add item', () => {
	it('creates the item with opening stock and redirects', async () => {
		const { redirect } = await create();
		expect(redirect!.status).toBe(303);
		const item = (await listItems(db))[0];
		expect(redirect!.location).toBe(`/inventory/${item.id}`);
		const got = (await getItem(db, item.id))!;
		expect(got.onHandBase).toBeCloseTo(4535.9237);
		expect(got.avgCostCentsPerBase).toBeCloseTo(80 / 453.59237);
		expect(got.isLow).toBe(false);
	});
	it('requires the cup weight for cup units on a weight item', async () => {
		const { result } = await create({ displayUnit: 'cup' });
		expect(result.status).toBe(400);
		expect(result.data.fields.displayUnit).toMatch(/1 cup weighs/);
		expect(await listItems(db)).toHaveLength(0);
	});
	it('converts "1 cup weighs" into a density', async () => {
		await create({ displayUnit: 'cup', gramsPerCup: '200', onHand: '', cost: '', minimum: '' });
		expect((await listItems(db))[0].gramsPerMl).toBeCloseTo(200 / 236.5882365);
	});
	it('leaves no item behind when the opening is invalid', async () => {
		const { result } = await create({ onHand: '0' });
		expect(result.status).toBe(400);
		expect(result.data.fields.onHand).toBeTruthy();
		expect(await listItems(db)).toHaveLength(0);
		const r2 = (await create({ cost: '' })).result;
		expect(r2.status).toBe(400);
		expect(r2.data.fields.cost).toBeTruthy();
		const r3 = (await create({ onHand: '', cost: '-1' })).result;
		expect(r3.status).toBe(400);
		expect(await listItems(db)).toHaveLength(0);
	});
	it('keeps sub-cent per-unit cost precision', async () => {
		await create({ displayUnit: 'g', onHand: '1000', cost: '0.004', minimum: '' });
		expect((await listItems(db))[0].avgCostCentsPerBase).toBeCloseTo(0.4);
	});
	it('accepts a cost of 0', async () => {
		const { redirect } = await create({ cost: '0' });
		expect(redirect!.status).toBe(303);
		expect((await listItems(db))[0].avgCostCentsPerBase).toBe(0);
	});
	it('creates with only the required fields', async () => {
		const { redirect } = await create({ onHand: '', cost: '', minimum: '' });
		expect(redirect!.status).toBe(303);
		expect((await listItems(db))[0].onHandBase).toBe(0);
	});
	it('returns name errors with the submitted values', async () => {
		const { result } = await create({ name: '' });
		expect(result.status).toBe(400);
		expect(result.data.fields.name).toBeTruthy();
		expect(result.data.values.displayUnit).toBe('lb');
	});
	it('load lists categories', async () => {
		await create({ category: 'Dry goods' });
		expect(
			(
				(await (newLoad as unknown as Fn)({
					url: new URL('http://localhost/inventory/new'),
					fetch
				})) as any
			).categories
		).toEqual(['Dry goods']);
	});
});

describe('add item with a barcode', () => {
	const CODE = '0071012010202';
	const createWith = (over: Record<string, string>) => {
		const set: { name: string; value: string; opts: { path: string } }[] = [];
		const p = outcome(
			(newActions.default as unknown as Fn)({
				request: form({
					name: 'Flour',
					kind: 'ingredient',
					dimension: 'mass',
					displayUnit: 'lb',
					...over
				}),
				locals: { user: { id: ownerId } },
				url: new URL('http://localhost/inventory/new'),
				cookies: {
					set: (name: string, value: string, opts: { path: string }) =>
						set.push({ name, value, opts })
				}
			})
		);
		return p.then((r) => ({ ...r, set }));
	};

	it('saves item, package and barcode together', async () => {
		const { redirect } = await createWith({
			barcode: CODE,
			packageSize: '5',
			packageUnit: 'lb'
		});
		expect(redirect!.status).toBe(303);
		const item = (await listItems(db))[0];
		expect(await knownBarcode(db, CODE)).toEqual({
			itemId: item.id,
			itemName: 'Flour',
			packageLabel: '5 lb'
		});
	});
	it('blank size with a barcode saves the item only and sets the flash cookie', async () => {
		const { redirect, set } = await createWith({
			barcode: CODE,
			packageSize: '',
			packageUnit: 'lb'
		});
		expect(redirect!.status).toBe(303);
		expect(await listItems(db)).toHaveLength(1);
		expect(await knownBarcode(db, CODE)).toBeNull();
		expect(set).toHaveLength(1);
		expect(set[0].name).toBe('measure-flash');
		expect(set[0].opts.path).toBe('/inventory');
		expect(set[0].value).toBe(
			"Added Flour. The barcode wasn't saved because the package has no size. Add it on this page."
		);
	});
	it('a size without a barcode is ignored', async () => {
		const { redirect, set } = await createWith({ packageSize: '5', packageUnit: 'lb' });
		expect(redirect!.status).toBe(303);
		expect(set).toHaveLength(0);
	});
	it('a taken barcode saves nothing', async () => {
		await createWith({ barcode: CODE, packageSize: '5', packageUnit: 'lb' });
		const { result } = await createWith({
			name: 'Other',
			barcode: CODE,
			packageSize: '2',
			packageUnit: 'lb'
		});
		expect(result.status).toBe(400);
		expect(await listItems(db)).toHaveLength(1);
		expect(result.data.fields.barcode).toMatch(/^This barcode is already on/);
	});
	it('a bad package size saves nothing', async () => {
		const { result } = await createWith({ barcode: CODE, packageSize: '-1', packageUnit: 'lb' });
		expect(result.status).toBe(400);
		expect(result.data.fields.packageSize).toBeTruthy();
		expect(await listItems(db)).toHaveLength(0);
	});
	it('a bad barcode gives BAD_BARCODE', async () => {
		const { result } = await createWith({
			barcode: '036000291453',
			packageSize: '5',
			packageUnit: 'lb'
		});
		expect(result.status).toBe(400);
		expect(result.data.fields.barcode).toBe(BAD_BARCODE);
		expect(await listItems(db)).toHaveLength(0);
	});
	it('the load with ?barcode= returns scan with known or name', async () => {
		const stub = vi.fn(async () =>
			Response.json({ status: 1, product: { product_name: 'Looked Up Flour' } })
		);
		const run = (q: string) =>
			(newLoad as unknown as Fn)({
				url: new URL('http://localhost/inventory/new' + q),
				fetch: stub
			});
		expect((await run('')).scan).toBeNull();
		await createWith({ barcode: CODE, packageSize: '5', packageUnit: 'lb' });
		const known = (await run('?barcode=' + CODE)).scan;
		expect(known.code).toBe(CODE);
		expect(known.known.itemName).toBe('Flour');
		await updateSettings(db, { barcodeLookup: true });
		const fresh = (await run('?barcode=036000291452')).scan;
		expect(fresh).toEqual({ code: '0036000291452', known: null, name: 'Looked Up Flour' });
	});
});

describe('inventory list', () => {
	it('an item below zero is flagged', async () => {
		await create();
		await create({ name: 'Salt' });
		const sugar = (await listItems(db)).find((i) => i.name === 'Sugar')!;
		const take = async (qtyBase: number) =>
			await recordDerivedMovement(db, {
				itemId: sugar.id,
				type: 'make',
				qtyBase,
				unitCostCents: null,
				occurredAt: Date.now(),
				createdBy: null
			});
		await take(-4535.9237);
		const flag = async () =>
			Object.fromEntries((await list('')).items.map((i: any) => [i.name, i.isNegative]));
		expect(await flag()).toEqual({ Salt: false, Sugar: false });
		await take(-100);
		expect(await flag()).toEqual({ Salt: false, Sugar: true });
	});
	it('filters by search and kind and formats rows', async () => {
		await create();
		await create({ name: 'Salt', onHand: '', cost: '', minimum: '' });
		const data = await list('?q=sug');
		expect(data.items).toHaveLength(1);
		expect(data.items[0]).toMatchObject({
			name: 'Sugar',
			onHandText: '10 lb',
			costText: '$0.80 / lb',
			isLow: false
		});
		expect((await list('?kind=packaging')).items).toHaveLength(0);
		expect((await list('')).items).toHaveLength(2);
	});
});

describe('archived items', () => {
	it('lists only archived items with archived=1', async () => {
		await create();
		await create({ name: 'Salt', onHand: '', cost: '', minimum: '' });
		const salt = (await listItems(db)).find((i) => i.name === 'Salt')!;
		await archiveItem(db, salt.id);
		const data = await list('?archived=1');
		expect(data.archived).toBe(true);
		expect(data.items.map((i: any) => i.name)).toEqual(['Salt']);
		expect(data.items[0].id).toBe(salt.id);
		const normal = await list('');
		expect(normal.archived).toBe(false);
		expect(normal.items.map((i: any) => i.name)).toEqual(['Sugar']);
	});
	it('add item points to the archived item with the same name', async () => {
		await create();
		const sugar = (await listItems(db))[0];
		await archiveItem(db, sugar.id);
		const { result } = await create({ name: ' sugar ' });
		expect(result.status).toBe(400);
		expect(result.data.fields.name).toBe(
			'An archived item has this name - restore it from Archived'
		);
		expect(result.data.archivedId).toBe(sugar.id);
	});
	it('a live duplicate keeps the plain message', async () => {
		await create();
		const { result } = await create();
		expect(result.data.fields.name).toBe('An item with this name already exists');
		expect(result.data.archivedId).toBeUndefined();
	});
});

describe('untracked items on the list', () => {
	it('hides untracked items unless asked, and marks them', async () => {
		await create({ name: 'Sugar' });
		await create({ name: 'Tap water', untracked: 'on' });
		const hidden = await list('');
		expect(hidden.items.map((i: any) => i.name)).toEqual(['Sugar']);
		expect(hidden.showUntracked).toBe(false);
		expect(hidden.untrackedCount).toBe(1);
		const shown = await list('?untracked=1');
		expect(shown.items.map((i: any) => [i.name, i.untracked])).toEqual([
			['Sugar', false],
			['Tap water', true]
		]);
		expect(shown.showUntracked).toBe(true);
	});
});
