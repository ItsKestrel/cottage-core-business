import { beforeEach, describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { items } from '../../src/lib/core/db/schema';
import { eq } from 'drizzle-orm';
import { createItem } from '../../src/lib/core/inventory/items';
import { createProduct } from '../../src/lib/core/products/products';
import {
	NEW_ITEM,
	productCost,
	productLines,
	saveProductLines,
	type ProductLineDraft
} from '../../src/lib/core/products/contents';
import { ValidationError } from '../../src/lib/core/errors';
import { openTestDb } from './helpers/db';

let db: CoreDb;
let pid: string;
let choc: string, sugar: string, oat: string, box: string, flour: string;

const made = async (name: string, cents: number) => {
	const id = (await createItem(db, { name, kind: 'made', dimension: 'count', displayUnit: 'each' }))
		.id;
	await db.update(items).set({ avgCostCentsPerBase: cents }).where(eq(items.id, id)).run();
	return id;
};
const line = (
	kind: 'content' | 'packaging',
	itemId: string,
	amount: string,
	unit = 'each'
): ProductLineDraft => ({ key: 'k' + Math.random(), kind, itemId, amount, unit });

beforeEach(async () => {
	db = await openTestDb();
	pid = (
		await createProduct(db, {
			name: 'Assorted dozen',
			priceCents: 1800,
			taxable: true,
			forSale: true
		})
	).id;
	choc = await made('Chocolate chip', 10);
	sugar = await made('Sugar', 12);
	oat = await made('Oatmeal', 8);
	box = (
		await createItem(db, {
			name: 'Kraft box',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await db.update(items).set({ avgCostCentsPerBase: 50 }).where(eq(items.id, box)).run();
	flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
});

const newPack = (name: string, amount = '1', unit = 'each'): ProductLineDraft => ({
	key: 'k' + Math.random(),
	kind: 'packaging',
	itemId: NEW_ITEM,
	newName: name,
	amount,
	unit
});

describe('a new packaging item typed on a line', () => {
	it('creates the packaging item and uses it', async () => {
		await saveProductLines(db, pid, [line('content', choc, '12'), newPack('Cello bag')]);
		const bag = await db.select().from(items).where(eq(items.name, 'Cello bag')).get();
		expect(bag).toMatchObject({ kind: 'packaging', dimension: 'count', displayUnit: 'each' });
		expect((await productLines(db, pid)).find((l) => l.kind === 'packaging')).toMatchObject({
			itemId: bag!.id,
			itemName: 'Cello bag'
		});
	});

	it('makes one item when the same new name is on two lines', async () => {
		await saveProductLines(db, pid, [newPack('Sticker'), newPack(' sticker ')]);
		expect(await db.select().from(items).where(eq(items.kind, 'packaging')).all()).toHaveLength(2);
		const ids = (await productLines(db, pid)).map((l) => l.itemId);
		expect(new Set(ids).size).toBe(1);
	});

	it('uses an existing packaging item with that name', async () => {
		await saveProductLines(db, pid, [newPack('kraft BOX')]);
		expect((await productLines(db, pid))[0].itemId).toBe(box);
	});

	it('refuses a name that belongs to a non-packaging item', async () => {
		const err = await (async () => {
			try {
				await saveProductLines(db, pid, [newPack('Flour')]);
			} catch (e) {
				return e;
			}
		})();
		expect(err).toBeInstanceOf(ValidationError);
		expect((err as ValidationError).fields).toEqual({ 'lines.0.item': 'Choose an item' });
	});

	it('does not create a made item from a content line', async () => {
		await expect(
			saveProductLines(db, pid, [{ ...newPack('Mystery cookie'), kind: 'content' }])
		).rejects.toThrow(ValidationError);
		expect(
			await db.select().from(items).where(eq(items.name, 'Mystery cookie')).get()
		).toBeUndefined();
	});
});

describe('product contents', () => {
	it('saves an assorted dozen with three content lines', async () => {
		await saveProductLines(db, pid, [
			line('content', choc, '4'),
			line('content', sugar, '4'),
			line('content', oat, '4'),
			line('packaging', box, '1')
		]);
		const rows = await productLines(db, pid);
		expect(rows.map((r) => [r.kind, r.itemName, r.amountText])).toEqual([
			['content', 'Chocolate chip', '4'],
			['content', 'Sugar', '4'],
			['content', 'Oatmeal', '4'],
			['packaging', 'Kraft box', '1']
		]);
		// Saving again replaces.
		await saveProductLines(db, pid, [line('content', choc, '1/2', 'each')]);
		expect(await productLines(db, pid)).toHaveLength(1);
	});

	it('refuses an ingredient as content', async () => {
		try {
			await saveProductLines(db, pid, [line('content', flour, '4', 'g')]);
			expect.unreachable();
		} catch (e) {
			expect((e as ValidationError).fields['lines.0.item']).toBe('Choose an item');
		}
		await expect(saveProductLines(db, pid, [line('packaging', choc, '1')])).rejects.toThrow(
			ValidationError
		);
		await expect(saveProductLines(db, pid, [line('content', choc, '0')])).rejects.toThrow(
			ValidationError
		);
	});

	it('costs a pack from contents and packaging', async () => {
		await saveProductLines(db, pid, [
			line('content', choc, '4'),
			line('content', sugar, '4'),
			line('content', oat, '4'),
			line('packaging', box, '1')
		]);
		expect(await productCost(db, pid)).toEqual({ centsPerPack: 170, incomplete: false });
	});

	it('is null with no contents', async () => {
		await saveProductLines(db, pid, [line('packaging', box, '1')]);
		expect(await productCost(db, pid)).toBeNull();
	});

	it('cost is incomplete when a content item has no cost and no recipe cost', async () => {
		const none = await made('Plain', 0);
		await saveProductLines(db, pid, [line('content', choc, '4'), line('content', none, '4')]);
		expect(await productCost(db, pid)).toEqual({ centsPerPack: 40, incomplete: true });
	});

	it('converts a content line in batch or grams through the made item', async () => {
		const dough = (
			await createItem(db, {
				name: 'Dough',
				kind: 'made',
				dimension: 'mass',
				displayUnit: 'g',
				basePerBatch: 600
			})
		).id;
		await db.update(items).set({ avgCostCentsPerBase: 0.5 }).where(eq(items.id, dough)).run();
		await saveProductLines(db, pid, [line('content', dough, '1/2', 'batch')]);
		expect(await productCost(db, pid)).toEqual({ centsPerPack: 150, incomplete: false });
		await saveProductLines(db, pid, [line('content', dough, '100', 'g')]);
		expect(await productCost(db, pid)).toEqual({ centsPerPack: 50, incomplete: false });
	});
});
