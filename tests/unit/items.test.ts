import { openDb } from '../../src/lib/server/db';
import { stockMovements } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { getSettings, updateSettings } from '../../src/lib/server/settings';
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
} from '../../src/lib/server/inventory/items';
import { densityFromCupGrams } from '../../src/lib/units';

const flour: ItemInput = {
	name: '  All-Purpose  Flour ',
	kind: 'ingredient',
	category: 'Dry',
	dimension: 'mass',
	displayUnit: 'lb',
	minimum: 10
};

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

it('creates an item with normalized name and base minimum', () => {
	const d = openDb(':memory:');
	const item = createItem(d, flour);
	expect(item.name).toBe('All-Purpose Flour');
	expect(item.minimumBase).toBeCloseTo(4535.9237, 4);
	expect(item.isLow).toBe(true);
	expect(item.archived).toBe(false);
});

it('rejects a duplicate name regardless of case', () => {
	const d = openDb(':memory:');
	createItem(d, flour);
	const f = fieldsOf(() => createItem(d, { ...flour, name: 'all-purpose flour' }));
	expect(f.name).toBe('An item with this name already exists');
});

it('validates name length, kind, dimension, density, minimum and costWindow', () => {
	const d = openDb(':memory:');
	expect(fieldsOf(() => createItem(d, { ...flour, name: '  ' }))).toHaveProperty('name');
	expect(fieldsOf(() => createItem(d, { ...flour, kind: 'x' as never }))).toHaveProperty('kind');
	expect(fieldsOf(() => createItem(d, { ...flour, dimension: 'x' as never }))).toHaveProperty(
		'dimension'
	);
	expect(fieldsOf(() => createItem(d, { ...flour, gramsPerMl: 0 }))).toHaveProperty('gramsPerMl');
	expect(fieldsOf(() => createItem(d, { ...flour, gramsPerEach: -1 }))).toHaveProperty(
		'gramsPerEach'
	);
	expect(fieldsOf(() => createItem(d, { ...flour, minimum: -1 }))).toHaveProperty('minimum');
	expect(fieldsOf(() => createItem(d, { ...flour, costWindow: 0 }))).toHaveProperty('costWindow');
	expect(fieldsOf(() => createItem(d, { ...flour, costWindow: 11 }))).toHaveProperty('costWindow');
	expect(createItem(d, { ...flour, costWindow: 5 }).id).toBeTruthy();
});

it('requires density for cup on a mass item', () => {
	const d = openDb(':memory:');
	const f = fieldsOf(() => createItem(d, { ...flour, displayUnit: 'cup' }));
	expect(f.displayUnit).toMatch(/1 cup weighs/);
	const ok = createItem(d, {
		...flour,
		displayUnit: 'cup',
		gramsPerMl: densityFromCupGrams(125)
	});
	expect(ok.displayUnit).toBe('cup');
});

it('locks dimension once a ledger row exists', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	const updated = updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' });
	expect(updated.dimension).toBe('count');
	d.insert(stockMovements)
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
	const f = fieldsOf(() => updateItem(d, a.id, flour));
	expect(f.dimension).toBe('Use Change measure to switch how this item is measured.');
	expect(updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' }).id).toBe(a.id);
});

it('locks dimension once the item has a package, even an archived one', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	const p = addPackage(d, a.id, { size: 5, unit: 'lb' });
	const f = fieldsOf(() =>
		updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' })
	);
	expect(f.dimension).toBe('Use Change measure to switch how this item is measured.');
	archivePackage(d, p.id);
	const f2 = fieldsOf(() =>
		updateItem(d, a.id, { ...flour, dimension: 'count', displayUnit: 'each' })
	);
	expect(f2.dimension).toBeTruthy();
	expect(listPackages(d, a.id, { includeArchived: true })[0].sizeBase).toBeCloseTo(2267.96185);
});

it('allows renaming an item to its own name', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	expect(updateItem(d, a.id, { ...flour, name: 'ALL-PURPOSE FLOUR' }).name).toBe(
		'ALL-PURPOSE FLOUR'
	);
});

it('adds packages with default labels and validates them', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	const p = addPackage(d, a.id, { size: 5, unit: 'lb' });
	expect(p.label).toBe('5 lb');
	expect(p.sizeBase).toBeCloseTo(2267.96185, 4);
	expect(fieldsOf(() => addPackage(d, a.id, { size: 0, unit: 'lb' }))).toHaveProperty('size');
	expect(fieldsOf(() => addPackage(d, a.id, { size: 1, unit: 'cup' }))).toHaveProperty('unit');
	addPackage(d, a.id, { size: 1, unit: 'lb', label: 'Small bag' });
	expect(listPackages(d, a.id).map((x) => x.label)).toEqual(['Small bag', '5 lb']);
	archivePackage(d, p.id);
	expect(listPackages(d, a.id)).toHaveLength(1);
	expect(listPackages(d, a.id, { includeArchived: true })).toHaveLength(2);
});

it('archives and restores items', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	archiveItem(d, a.id);
	expect(listItems(d)).toHaveLength(0);
	expect(listItems(d, { includeArchived: true })[0].archived).toBe(true);
	restoreItem(d, a.id);
	expect(listItems(d)).toHaveLength(1);
});

it('searches, filters and lists categories', () => {
	const d = openDb(':memory:');
	createItem(d, flour);
	createItem(d, { ...flour, name: 'bags', kind: 'packaging', category: 'Boxes' });
	createItem(d, { ...flour, name: 'Eggs', category: 'Dry' });
	expect(listItems(d, { search: 'FLO' }).map((i) => i.name)).toEqual(['All-Purpose Flour']);
	expect(listItems(d, { search: 'box' }).map((i) => i.name)).toEqual(['bags']);
	expect(listItems(d, { kind: 'packaging' })).toHaveLength(1);
	expect(listItems(d).map((i) => i.name)).toEqual(['All-Purpose Flour', 'bags', 'Eggs']);
	expect(listCategories(d)).toEqual(['Boxes', 'Dry']);
});

describe('settings costWindow', () => {
	const base = { businessName: 'X', currency: 'USD', timezone: 'UTC' };
	it('defaults to 3 and persists updates', () => {
		const d = openDb(':memory:');
		updateSettings(d, base);
		expect(getSettings(d)?.costWindow).toBe(3);
		updateSettings(d, { costWindow: 4 });
		expect(getSettings(d)?.costWindow).toBe(4);
	});
	it('rejects out-of-range values', () => {
		const d = openDb(':memory:');
		updateSettings(d, base);
		expect(fieldsOf(() => updateSettings(d, { costWindow: 0 }))).toHaveProperty('costWindow');
		expect(fieldsOf(() => updateSettings(d, { costWindow: 11 }))).toHaveProperty('costWindow');
	});
});

it('rejects an unknown display unit without throwing a TypeError', () => {
	const d = openDb(':memory:');
	expect(fieldsOf(() => createItem(d, { ...flour, displayUnit: 'bogus' as never }))).toHaveProperty(
		'displayUnit'
	);
});

it('rejects an unknown package unit', () => {
	const d = openDb(':memory:');
	const a = createItem(d, flour);
	expect(fieldsOf(() => addPackage(d, a.id, { size: 1, unit: 'bogus' as never }))).toHaveProperty(
		'unit'
	);
});

it('refuses a package on a made item', () => {
	const d = openDb(':memory:');
	const m = createItem(d, {
		name: 'Cookies',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch'
	});
	expect(fieldsOf(() => addPackage(d, m.id, { size: 1, unit: 'batch' }))).toEqual({
		item: 'Made items have no packages'
	});
});

describe('switches', () => {
	it('new items have both switches off', () => {
		const d = openDb(':memory:');
		const item = createItem(d, flour);
		expect(item.noCost).toBe(false);
		expect(item.untracked).toBe(false);
	});

	it('the switches save and read back', () => {
		const d = openDb(':memory:');
		const item = createItem(d, { ...flour, noCost: true, untracked: true });
		expect(item).toMatchObject({ noCost: true, untracked: true });
		const back = updateItem(d, item.id, { ...flour, noCost: false, untracked: false });
		expect(back).toMatchObject({ noCost: false, untracked: false });
	});

	it('an update that leaves the switches out keeps them', () => {
		const d = openDb(':memory:');
		const item = createItem(d, { ...flour, noCost: true, untracked: true });
		expect(updateItem(d, item.id, flour)).toMatchObject({ noCost: true, untracked: true });
	});

	it('an untracked item is never low', () => {
		const d = openDb(':memory:');
		const item = createItem(d, { ...flour, minimum: 5, untracked: true });
		expect(item.onHandBase).toBe(0);
		expect(item.isLow).toBe(false);
	});
});

it('listItems hides or shows untracked items', () => {
	const d = openDb(':memory:');
	createItem(d, flour);
	createItem(d, { ...flour, name: 'Tap water', untracked: true });
	const names = (untracked?: 'hide' | 'only' | 'include') =>
		listItems(d, untracked ? { untracked } : {}).map((i) => i.name);
	expect(names()).toEqual(['All-Purpose Flour', 'Tap water']);
	expect(names('include')).toEqual(['All-Purpose Flour', 'Tap water']);
	expect(names('hide')).toEqual(['All-Purpose Flour']);
	expect(names('only')).toEqual(['Tap water']);
});
