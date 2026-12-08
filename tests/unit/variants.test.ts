import { describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import {
	archiveItem,
	createItem,
	restoreItem,
	updateItem,
	type ItemInput
} from '../../src/lib/server/inventory/items';
import { changeMeasure } from '../../src/lib/server/inventory/measure';
import {
	archiveVariant,
	createVariant,
	getVariant,
	listVariants,
	restoreVariant,
	updateVariant
} from '../../src/lib/server/inventory/variants';
import { UNITS } from '../../src/lib/units';

const T0 = Date.UTC(2026, 11, 7, 12);

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

const lemonInput: ItemInput = {
	name: 'Lemon',
	kind: 'ingredient',
	dimension: 'count',
	displayUnit: 'each',
	countLabel: 'lemon'
};
const eggInput: ItemInput = {
	name: 'Egg',
	kind: 'ingredient',
	dimension: 'count',
	displayUnit: 'each'
};

function setup(): { db: AppDb; lemon: string; egg: string } {
	const db = openDb(':memory:');
	return { db, lemon: createItem(db, lemonInput).id, egg: createItem(db, eggInput).id };
}

describe('variants', () => {
	it('adds a variant with its yield per parent unit', () => {
		const { db, lemon } = setup();
		const zest = createVariant(db, lemon, { name: ' Lemon  zest ', unit: 'tbsp', gives: 3 });
		expect(zest).toMatchObject({
			itemId: lemon,
			name: 'Lemon zest',
			dimension: 'volume',
			unit: 'tbsp',
			countLabel: null,
			needsYield: false,
			archived: false
		});
		expect(zest.yieldBase).toBeCloseTo(3 * UNITS.tbsp.toBase, 9);

		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'kg'
		}).id;
		const sifted = createVariant(db, flour, { name: 'Sifted flour', unit: 'g', gives: 500 });
		expect(sifted.yieldBase).toBeCloseTo(0.5, 9);
		expect(listVariants(db, lemon).map((v) => v.name)).toEqual(['Lemon zest']);
	});

	it('keeps a count variant’s label', () => {
		const { db, egg } = setup();
		const yolk = createVariant(db, egg, {
			name: 'Egg yolk',
			unit: 'each',
			countLabel: 'yolk',
			gives: 1
		});
		expect(yolk).toMatchObject({ dimension: 'count', countLabel: 'yolk', yieldBase: 1 });
	});

	it('checks the unit and the yield', () => {
		const { db, egg } = setup();
		expect(
			fieldsOf(() => createVariant(db, egg, { name: 'Egg yolk', unit: 'x' as never, gives: 1 }))
				.unit
		).toBe('Choose a unit');
		expect(
			fieldsOf(() => createVariant(db, egg, { name: 'Egg yolk', unit: 'batch', gives: 1 })).unit
		).toBe('Choose a unit');
		expect(
			fieldsOf(() => createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 0 })).gives
		).toBe('Must be greater than 0');
		expect(fieldsOf(() => createVariant(db, egg, { name: ' ', unit: 'each', gives: 1 })).name).toBe(
			'Name must be 1 to 80 characters'
		);
	});

	it('a variant can’t share a name with an item or another variant', () => {
		const { db, egg, lemon } = setup();
		expect(
			fieldsOf(() => createVariant(db, egg, { name: 'lemon', unit: 'each', gives: 1 })).name
		).toBe('An item with this name already exists');
		createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		expect(
			fieldsOf(() => createVariant(db, lemon, { name: 'EGG YOLK', unit: 'each', gives: 1 })).name
		).toBe('A variant with this name already exists');
		const white = createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		expect(
			fieldsOf(() => updateVariant(db, white.id, { name: 'Egg yolk', unit: 'each', gives: 1 })).name
		).toBe('A variant with this name already exists');
		// Its own name is fine.
		expect(updateVariant(db, white.id, { name: 'Egg White', unit: 'each', gives: 2 }).name).toBe(
			'Egg White'
		);
	});

	it('an item can’t take a variant’s name', () => {
		const { db, egg } = setup();
		createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		expect(fieldsOf(() => createItem(db, { ...eggInput, name: 'egg yolk' })).name).toBe(
			'A variant with this name already exists'
		);
		expect(fieldsOf(() => updateItem(db, egg, { ...eggInput, name: 'Egg Yolk' })).name).toBe(
			'A variant with this name already exists'
		);
	});

	it('only ingredients have variants', () => {
		const db = openDb(':memory:');
		const box = createItem(db, {
			name: 'Box',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		}).id;
		expect(
			fieldsOf(() => createVariant(db, box, { name: 'Lid', unit: 'each', gives: 1 })).item
		).toBe('Only ingredients have variants');
	});

	it('updates the unit and yield, and archives', () => {
		const { db, lemon } = setup();
		const zest = createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 });
		const v = updateVariant(db, zest.id, { name: 'Lemon zest', unit: 'tsp', gives: 3 });
		expect(v.unit).toBe('tsp');
		expect(v.yieldBase).toBeCloseTo(3 * UNITS.tsp.toBase, 9);
		archiveVariant(db, zest.id);
		expect(listVariants(db, lemon)).toEqual([]);
		expect(listVariants(db, lemon, { includeArchived: true })[0].archived).toBe(true);
	});

	it('archiving the parent archives its variants', () => {
		const { db, egg } = setup();
		const yolk = createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		const white = createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		archiveVariant(db, white.id);
		archiveItem(db, egg);
		expect(getVariant(db, yolk.id)!.archived).toBe(true);
		restoreItem(db, egg);
		// Only the ones archived with it come back.
		expect(getVariant(db, yolk.id)!.archived).toBe(false);
		expect(getVariant(db, white.id)!.archived).toBe(true);
	});

	it('a measure change without conversion flags the yield', () => {
		const { db, egg } = setup();
		const yolk = createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		changeMeasure(db, egg, { dimension: 'mass' }, null, T0);
		expect(getVariant(db, yolk.id)!.needsYield).toBe(true);
		// Entering it again clears the flag.
		expect(
			updateVariant(db, yolk.id, { name: 'Egg yolk', unit: 'each', gives: 0.02 }).needsYield
		).toBe(false);
	});

	it('a converted measure change scales the yield', () => {
		const { db, egg } = setup();
		const yolk = createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		changeMeasure(db, egg, { dimension: 'mass', gramsPerEach: 50 }, null, T0);
		const v = getVariant(db, yolk.id)!;
		expect(v.yieldBase).toBeCloseTo(0.02, 9);
		expect(v.needsYield).toBe(false);
	});

	it('switching the measure with Save flags the yield', () => {
		const { db, lemon } = setup();
		const zest = createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 });
		updateItem(db, lemon, { ...lemonInput, dimension: 'mass', displayUnit: 'g', countLabel: null });
		expect(getVariant(db, zest.id)!.needsYield).toBe(true);
	});

	it('an archived variant’s name says where to restore it', () => {
		const { db, egg } = setup();
		const white = createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		archiveVariant(db, white.id);
		const said = "An archived variant has this name - restore it on Egg's page";
		expect(
			fieldsOf(() => createVariant(db, egg, { name: 'egg white', unit: 'each', gives: 1 })).name
		).toBe(said);
		expect(fieldsOf(() => createItem(db, { ...eggInput, name: 'Egg white' })).name).toBe(said);
		restoreVariant(db, white.id);
		expect(listVariants(db, egg).map((v) => v.name)).toEqual(['Egg white']);
	});
});
