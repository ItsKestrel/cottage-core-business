import { stockMovements } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { getSettings, updateSettings } from '../../src/lib/core/settings';
import {
	addPackage,
	archiveItem,
	archivePackage,
	createItem,
	listCategories,
	listItems,
	listPackages,
	restoreItem,
	updateItem,
	type ItemInput
} from '../../src/lib/core/inventory/items';
import { densityFromCupGrams } from '../../src/lib/units';
import { openTestDb } from './helpers/db';

const flour: ItemInput = {
	name: '  All-Purpose  Flour ',
	kind: 'ingredient',
	category: 'Dry',
	dimension: 'mass',
	displayUnit: 'lb',
	minimum: 10
};

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

it('creates an item with normalized name and base minimum', async () => {
	const d = await openTestDb();
	const item = await createItem(d, flour);
	expect(item.name).toBe('All-Purpose Flour');
	expect(item.minimumBase).toBeCloseTo(4535.9237, 4);
	expect(item.isLow).toBe(true);
	expect(item.archived).toBe(false);
});

it('rejects a duplicate name regardless of case', async () => {
	const d = await openTestDb();
	await createItem(d, flour);
	const f = await fieldsOf(
		async () => await createItem(d, { ...flour, name: 'all-purpose flour' })
	);
	expect(f.name).toBe('An item with this name already exists');
});

it('validates name length, kind, dimension, density, minimum and costWindow', async () => {
	const d = await openTestDb();
	expect(await fieldsOf(async () => await createItem(d, { ...flour, name: '  ' }))).toHaveProperty(
		'name'
	);
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, kind: 'x' as never }))
	).toHaveProperty('kind');
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, dimension: 'x' as never }))
	).toHaveProperty('dimension');
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, gramsPerMl: 0 }))
	).toHaveProperty('gramsPerMl');
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, gramsPerEach: -1 }))
	).toHaveProperty('gramsPerEach');
	expect(await fieldsOf(async () => await createItem(d, { ...flour, minimum: -1 }))).toHaveProperty(
		'minimum'
	);
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, costWindow: 0 }))
	).toHaveProperty('costWindow');
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, costWindow: 11 }))
	).toHaveProperty('costWindow');
	expect((await createItem(d, { ...flour, costWindow: 5 })).id).toBeTruthy();
});

it('requires density for cup on a mass item', async () => {
	const d = await openTestDb();
	const f = await fieldsOf(async () => await createItem(d, { ...flour, displayUnit: 'cup' }));
	expect(f.displayUnit).toMatch(/1 cup weighs/);
	const ok = await createItem(d, {
		...flour,
		displayUnit: 'cup',
		gramsPerMl: densityFromCupGrams(125)
	});
	expect(ok.displayUnit).toBe('cup');
});

it('locks dimension once a ledger row exists', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	const updated = await updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' });
	expect(updated.dimension).toBe('count');
	await d
		.insert(stockMovements)
		.values({
			id: crypto.randomUUID(),
			itemId: a.id,
			type: 'opening',
			qtyBase: 1,
			unitCostCents: 1,
			occurredAt: 1,
			createdAt: 1
		})
		.run();
	const f = await fieldsOf(async () => await updateItem(d, a.id, flour));
	expect(f.dimension).toBe('Use Change measure to switch how this item is measured.');
	expect(
		(await updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' })).id
	).toBe(a.id);
});

it('locks dimension once the item has a package, even an archived one', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	const p = await addPackage(d, a.id, { size: 5, unit: 'lb' });
	const f = await fieldsOf(
		async () => await updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' })
	);
	expect(f.dimension).toBe('Use Change measure to switch how this item is measured.');
	await archivePackage(d, p.id);
	const f2 = await fieldsOf(
		async () => await updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' })
	);
	expect(f2.dimension).toBeTruthy();
	expect((await listPackages(d, a.id, { includeArchived: true }))[0].sizeBase).toBeCloseTo(
		2267.96185
	);
});

it('allows renaming an item to its own name', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	expect((await updateItem(d, a.id, { ...flour, name: 'ALL-PURPOSE FLOUR' })).name).toBe(
		'ALL-PURPOSE FLOUR'
	);
});

it('adds packages with default labels and validates them', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	const p = await addPackage(d, a.id, { size: 5, unit: 'lb' });
	expect(p.label).toBe('5 lb');
	expect(p.sizeBase).toBeCloseTo(2267.96185, 4);
	expect(
		await fieldsOf(async () => await addPackage(d, a.id, { size: 0, unit: 'lb' }))
	).toHaveProperty('size');
	expect(
		await fieldsOf(async () => await addPackage(d, a.id, { size: 1, unit: 'cup' }))
	).toHaveProperty('unit');
	await addPackage(d, a.id, { size: 1, unit: 'lb', label: 'Small bag' });
	expect((await listPackages(d, a.id)).map((x) => x.label)).toEqual(['Small bag', '5 lb']);
	await archivePackage(d, p.id);
	expect(await listPackages(d, a.id)).toHaveLength(1);
	expect(await listPackages(d, a.id, { includeArchived: true })).toHaveLength(2);
});

it('archives and restores items', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	await archiveItem(d, a.id);
	expect(await listItems(d)).toHaveLength(0);
	expect((await listItems(d, { includeArchived: true }))[0].archived).toBe(true);
	await restoreItem(d, a.id);
	expect(await listItems(d)).toHaveLength(1);
});

it('searches, filters and lists categories', async () => {
	const d = await openTestDb();
	await createItem(d, flour);
	await createItem(d, { ...flour, name: 'bags', kind: 'packaging', category: 'Boxes' });
	await createItem(d, { ...flour, name: 'Eggs', category: 'Dry' });
	expect((await listItems(d, { search: 'FLO' })).map((i) => i.name)).toEqual(['All-Purpose Flour']);
	expect((await listItems(d, { search: 'box' })).map((i) => i.name)).toEqual(['bags']);
	expect(await listItems(d, { kind: 'packaging' })).toHaveLength(1);
	expect((await listItems(d)).map((i) => i.name)).toEqual(['All-Purpose Flour', 'bags', 'Eggs']);
	expect(await listCategories(d)).toEqual(['Boxes', 'Dry']);
});

describe('settings costWindow', () => {
	const base = { businessName: 'X', currency: 'USD', timezone: 'UTC' };
	it('defaults to 3 and persists updates', async () => {
		const d = await openTestDb();
		await updateSettings(d, base);
		expect((await getSettings(d))?.costWindow).toBe(3);
		await updateSettings(d, { costWindow: 4 });
		expect((await getSettings(d))?.costWindow).toBe(4);
	});
	it('rejects out-of-range values', async () => {
		const d = await openTestDb();
		await updateSettings(d, base);
		expect(await fieldsOf(async () => await updateSettings(d, { costWindow: 0 }))).toHaveProperty(
			'costWindow'
		);
		expect(await fieldsOf(async () => await updateSettings(d, { costWindow: 11 }))).toHaveProperty(
			'costWindow'
		);
	});
});

it('rejects an unknown display unit without throwing a TypeError', async () => {
	const d = await openTestDb();
	expect(
		await fieldsOf(async () => await createItem(d, { ...flour, displayUnit: 'bogus' as never }))
	).toHaveProperty('displayUnit');
});

it('rejects an unknown package unit', async () => {
	const d = await openTestDb();
	const a = await createItem(d, flour);
	expect(
		await fieldsOf(async () => await addPackage(d, a.id, { size: 1, unit: 'bogus' as never }))
	).toHaveProperty('unit');
});

it('refuses a package on a made item', async () => {
	const d = await openTestDb();
	const m = await createItem(d, {
		name: 'Cookies',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch'
	});
	expect(await fieldsOf(async () => await addPackage(d, m.id, { size: 1, unit: 'batch' }))).toEqual(
		{
			item: 'Made items have no packages'
		}
	);
});

describe('switches', () => {
	it('new items have both switches off', async () => {
		const d = await openTestDb();
		const item = await createItem(d, flour);
		expect(item.noCost).toBe(false);
		expect(item.untracked).toBe(false);
	});

	it('the switches save and read back', async () => {
		const d = await openTestDb();
		const item = await createItem(d, { ...flour, noCost: true, untracked: true });
		expect(item).toMatchObject({ noCost: true, untracked: true });
		const back = await updateItem(d, item.id, { ...flour, noCost: false, untracked: false });
		expect(back).toMatchObject({ noCost: false, untracked: false });
	});

	it('an update that leaves the switches out keeps them', async () => {
		const d = await openTestDb();
		const item = await createItem(d, { ...flour, noCost: true, untracked: true });
		expect(await updateItem(d, item.id, flour)).toMatchObject({ noCost: true, untracked: true });
	});

	it('an untracked item is never low', async () => {
		const d = await openTestDb();
		const item = await createItem(d, { ...flour, minimum: 5, untracked: true });
		expect(item.onHandBase).toBe(0);
		expect(item.isLow).toBe(false);
	});
});

it('listItems hides or shows untracked items', async () => {
	const d = await openTestDb();
	await createItem(d, flour);
	await createItem(d, { ...flour, name: 'Tap water', untracked: true });
	const names = async (untracked?: 'hide' | 'only' | 'include') =>
		(await listItems(d, untracked ? { untracked } : {})).map((i) => i.name);
	expect(await names()).toEqual(['All-Purpose Flour', 'Tap water']);
	expect(await names('include')).toEqual(['All-Purpose Flour', 'Tap water']);
	expect(await names('hide')).toEqual(['All-Purpose Flour']);
	expect(await names('only')).toEqual(['Tap water']);
});
