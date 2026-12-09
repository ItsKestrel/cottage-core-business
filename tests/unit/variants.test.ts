import { describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { ValidationError } from '../../src/lib/core/errors';
import {
	archiveItem,
	createItem,
	restoreItem,
	updateItem,
	type ItemInput
} from '../../src/lib/core/inventory/items';
import { changeMeasure } from '../../src/lib/core/inventory/measure';
import {
	archiveVariant,
	createVariant,
	getVariant,
	listVariants,
	restoreVariant,
	updateVariant
} from '../../src/lib/core/inventory/variants';
import { UNITS } from '../../src/lib/units';
import { openTestDb } from './helpers/db';

const T0 = Date.UTC(2026, 11, 7, 12);

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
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

async function setup(): Promise<{ db: CoreDb; lemon: string; egg: string }> {
	const db = await openTestDb();
	return {
		db,
		lemon: (await createItem(db, lemonInput)).id,
		egg: (await createItem(db, eggInput)).id
	};
}

describe('variants', () => {
	it('adds a variant with its yield per parent unit', async () => {
		const { db, lemon } = await setup();
		const zest = await createVariant(db, lemon, { name: ' Lemon  zest ', unit: 'tbsp', gives: 3 });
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

		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'kg'
			})
		).id;
		const sifted = await createVariant(db, flour, { name: 'Sifted flour', unit: 'g', gives: 500 });
		expect(sifted.yieldBase).toBeCloseTo(0.5, 9);
		expect((await listVariants(db, lemon)).map((v) => v.name)).toEqual(['Lemon zest']);
	});

	it('keeps a count variant’s label', async () => {
		const { db, egg } = await setup();
		const yolk = await createVariant(db, egg, {
			name: 'Egg yolk',
			unit: 'each',
			countLabel: 'yolk',
			gives: 1
		});
		expect(yolk).toMatchObject({ dimension: 'count', countLabel: 'yolk', yieldBase: 1 });
	});

	it('checks the unit and the yield', async () => {
		const { db, egg } = await setup();
		expect(
			(
				await fieldsOf(
					async () =>
						await createVariant(db, egg, { name: 'Egg yolk', unit: 'x' as never, gives: 1 })
				)
			).unit
		).toBe('Choose a unit');
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, egg, { name: 'Egg yolk', unit: 'batch', gives: 1 })
				)
			).unit
		).toBe('Choose a unit');
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 0 })
				)
			).gives
		).toBe('Must be greater than 0');
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, egg, { name: ' ', unit: 'each', gives: 1 })
				)
			).name
		).toBe('Name must be 1 to 80 characters');
	});

	it('a variant can’t share a name with an item or another variant', async () => {
		const { db, egg, lemon } = await setup();
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, egg, { name: 'lemon', unit: 'each', gives: 1 })
				)
			).name
		).toBe('An item with this name already exists');
		await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, lemon, { name: 'EGG YOLK', unit: 'each', gives: 1 })
				)
			).name
		).toBe('A variant with this name already exists');
		const white = await createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		expect(
			(
				await fieldsOf(
					async () =>
						await updateVariant(db, white.id, { name: 'Egg yolk', unit: 'each', gives: 1 })
				)
			).name
		).toBe('A variant with this name already exists');
		// Its own name is fine.
		expect(
			(await updateVariant(db, white.id, { name: 'Egg White', unit: 'each', gives: 2 })).name
		).toBe('Egg White');
	});

	it('an item can’t take a variant’s name', async () => {
		const { db, egg } = await setup();
		await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		expect(
			(await fieldsOf(async () => await createItem(db, { ...eggInput, name: 'egg yolk' }))).name
		).toBe('A variant with this name already exists');
		expect(
			(await fieldsOf(async () => await updateItem(db, egg, { ...eggInput, name: 'Egg Yolk' })))
				.name
		).toBe('A variant with this name already exists');
	});

	it('only ingredients have variants', async () => {
		const db = await openTestDb();
		const box = (
			await createItem(db, {
				name: 'Box',
				kind: 'packaging',
				dimension: 'count',
				displayUnit: 'each'
			})
		).id;
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, box, { name: 'Lid', unit: 'each', gives: 1 })
				)
			).item
		).toBe('Only ingredients have variants');
	});

	it('updates the unit and yield, and archives', async () => {
		const { db, lemon } = await setup();
		const zest = await createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 });
		const v = await updateVariant(db, zest.id, { name: 'Lemon zest', unit: 'tsp', gives: 3 });
		expect(v.unit).toBe('tsp');
		expect(v.yieldBase).toBeCloseTo(3 * UNITS.tsp.toBase, 9);
		await archiveVariant(db, zest.id);
		expect(await listVariants(db, lemon)).toEqual([]);
		expect((await listVariants(db, lemon, { includeArchived: true }))[0].archived).toBe(true);
	});

	it('archiving the parent archives its variants', async () => {
		const { db, egg } = await setup();
		const yolk = await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		const white = await createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		await archiveVariant(db, white.id);
		await archiveItem(db, egg);
		expect((await getVariant(db, yolk.id))!.archived).toBe(true);
		await restoreItem(db, egg);
		// Only the ones archived with it come back.
		expect((await getVariant(db, yolk.id))!.archived).toBe(false);
		expect((await getVariant(db, white.id))!.archived).toBe(true);
	});

	it('a measure change without conversion flags the yield', async () => {
		const { db, egg } = await setup();
		const yolk = await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		await changeMeasure(db, egg, { dimension: 'mass' }, null, T0);
		expect((await getVariant(db, yolk.id))!.needsYield).toBe(true);
		// Entering it again clears the flag.
		expect(
			(await updateVariant(db, yolk.id, { name: 'Egg yolk', unit: 'each', gives: 0.02 })).needsYield
		).toBe(false);
	});

	it('a converted measure change scales the yield', async () => {
		const { db, egg } = await setup();
		const yolk = await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', gives: 1 });
		await changeMeasure(db, egg, { dimension: 'mass', gramsPerEach: 50 }, null, T0);
		const v = (await getVariant(db, yolk.id))!;
		expect(v.yieldBase).toBeCloseTo(0.02, 9);
		expect(v.needsYield).toBe(false);
	});

	it('switching the measure with Save flags the yield', async () => {
		const { db, lemon } = await setup();
		const zest = await createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 });
		await updateItem(db, lemon, {
			...lemonInput,
			dimension: 'mass',
			displayUnit: 'g',
			countLabel: null
		});
		expect((await getVariant(db, zest.id))!.needsYield).toBe(true);
	});

	it('an archived variant’s name says where to restore it', async () => {
		const { db, egg } = await setup();
		const white = await createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 });
		await archiveVariant(db, white.id);
		const said = "An archived variant has this name - restore it on Egg's page";
		expect(
			(
				await fieldsOf(
					async () => await createVariant(db, egg, { name: 'egg white', unit: 'each', gives: 1 })
				)
			).name
		).toBe(said);
		expect(
			(await fieldsOf(async () => await createItem(db, { ...eggInput, name: 'Egg white' }))).name
		).toBe(said);
		await restoreVariant(db, white.id);
		expect((await listVariants(db, egg)).map((v) => v.name)).toEqual(['Egg white']);
	});
});
