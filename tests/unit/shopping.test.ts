import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	addPackage,
	archiveItem,
	createItem,
	type ItemInput
} from '../../src/lib/server/inventory/items';
import { recordCount, recordOpening } from '../../src/lib/server/inventory/ledger';
import { shoppingList } from '../../src/lib/server/inventory/shopping';
import { toBase } from '../../src/lib/units';

const LB = 453.59237;
let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const flourInput: ItemInput = {
	name: 'Flour',
	kind: 'ingredient',
	dimension: 'mass',
	displayUnit: 'lb',
	minimum: 10
};
const stock = (itemId: string, lb: number) =>
	recordOpening(db, { itemId, qtyBase: lb * LB, unitCostCents: 0.1, occurredAt: 1, userId: null });

it('computes need and picks the package that minimises overbuying', () => {
	const f = createItem(db, flourInput);
	addPackage(db, f.id, { size: 25, unit: 'lb' });
	addPackage(db, f.id, { size: 5, unit: 'lb' });
	stock(f.id, 3);
	const lines = shoppingList(db);
	expect(lines).toHaveLength(1);
	expect(lines[0].neededBase / LB).toBeCloseTo(7, 5);
	expect(lines[0].suggestion).toEqual({ packageLabel: '5 lb', count: 2 });
});

it('excludes items at or above minimum, without minimum, and archived', () => {
	const at = createItem(db, { ...flourInput, name: 'At' });
	stock(at.id, 10);
	createItem(db, { ...flourInput, name: 'NoMin', minimum: null });
	const arch = createItem(db, { ...flourInput, name: 'Arch' });
	archiveItem(db, arch.id);
	expect(shoppingList(db)).toEqual([]);
});

it('treats negative on-hand as needing more', () => {
	const f = createItem(db, flourInput);
	recordCount(db, {
		occurredAt: 1,
		userId: null,
		counts: [{ itemId: f.id, actualBase: toBase(-2, 'lb', f), reason: 'test' }]
	});
	expect(shoppingList(db)[0].neededBase / LB).toBeCloseTo(12, 5);
});

it('has null suggestion without packages', () => {
	createItem(db, flourInput);
	expect(shoppingList(db)[0].suggestion).toBeNull();
});

it('orders by kind then name', () => {
	createItem(db, { ...flourInput, name: 'Bags', kind: 'packaging' });
	createItem(db, { ...flourInput, name: 'Zest' });
	createItem(db, { ...flourInput, name: 'Apple' });
	expect(shoppingList(db).map((l) => l.item.name)).toEqual(['Apple', 'Zest', 'Bags']);
});
