import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { items } from '../../src/lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { createItem } from '../../src/lib/server/inventory/items';
import { createProduct } from '../../src/lib/server/products/products';
import {
	NEW_ITEM,
	productCost,
	productLines,
	saveProductLines,
	type ProductLineDraft
} from '../../src/lib/server/products/contents';
import { ValidationError } from '../../src/lib/server/errors';

let db: AppDb;
let pid: string;
let choc: string, sugar: string, oat: string, box: string, flour: string;

const made = (name: string, cents: number) => {
	const id = createItem(db, { name, kind: 'made', dimension: 'count', displayUnit: 'each' }).id;
	db.update(items).set({ avgCostCentsPerBase: cents }).where(eq(items.id, id)).run();
	return id;
};
const line = (
	kind: 'content' | 'packaging',
	itemId: string,
	amount: string,
	unit = 'each'
): ProductLineDraft => ({ key: 'k' + Math.random(), kind, itemId, amount, unit });

beforeEach(() => {
	db = openDb(':memory:');
	pid = createProduct(db, {
		name: 'Assorted dozen',
		priceCents: 1800,
		taxable: true,
		forSale: true
	}).id;
	choc = made('Chocolate chip', 10);
	sugar = made('Sugar', 12);
	oat = made('Oatmeal', 8);
	box = createItem(db, {
		name: 'Kraft box',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	db.update(items).set({ avgCostCentsPerBase: 50 }).where(eq(items.id, box)).run();
	flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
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
	it('creates the packaging item and uses it', () => {
		saveProductLines(db, pid, [line('content', choc, '12'), newPack('Cello bag')]);
		const bag = db.select().from(items).where(eq(items.name, 'Cello bag')).get();
		expect(bag).toMatchObject({ kind: 'packaging', dimension: 'count', displayUnit: 'each' });
		expect(productLines(db, pid).find((l) => l.kind === 'packaging')).toMatchObject({
			itemId: bag!.id,
			itemName: 'Cello bag'
		});
	});

	it('makes one item when the same new name is on two lines', () => {
		saveProductLines(db, pid, [newPack('Sticker'), newPack(' sticker ')]);
		expect(db.select().from(items).where(eq(items.kind, 'packaging')).all()).toHaveLength(2);
		const ids = productLines(db, pid).map((l) => l.itemId);
		expect(new Set(ids).size).toBe(1);
	});

	it('uses an existing packaging item with that name', () => {
		saveProductLines(db, pid, [newPack('kraft BOX')]);
		expect(productLines(db, pid)[0].itemId).toBe(box);
	});

	it('refuses a name that belongs to a non-packaging item', () => {
		const err = (() => {
			try {
				saveProductLines(db, pid, [newPack('Flour')]);
			} catch (e) {
				return e;
			}
		})();
		expect(err).toBeInstanceOf(ValidationError);
		expect((err as ValidationError).fields).toEqual({ 'lines.0.item': 'Choose an item' });
	});

	it('does not create a made item from a content line', () => {
		expect(() =>
			saveProductLines(db, pid, [{ ...newPack('Mystery cookie'), kind: 'content' }])
		).toThrow(ValidationError);
		expect(db.select().from(items).where(eq(items.name, 'Mystery cookie')).get()).toBeUndefined();
	});
});

describe('product contents', () => {
	it('saves an assorted dozen with three content lines', () => {
		saveProductLines(db, pid, [
			line('content', choc, '4'),
			line('content', sugar, '4'),
			line('content', oat, '4'),
			line('packaging', box, '1')
		]);
		const rows = productLines(db, pid);
		expect(rows.map((r) => [r.kind, r.itemName, r.amountText])).toEqual([
			['content', 'Chocolate chip', '4'],
			['content', 'Sugar', '4'],
			['content', 'Oatmeal', '4'],
			['packaging', 'Kraft box', '1']
		]);
		// Saving again replaces.
		saveProductLines(db, pid, [line('content', choc, '1/2', 'each')]);
		expect(productLines(db, pid)).toHaveLength(1);
	});

	it('refuses an ingredient as content', () => {
		try {
			saveProductLines(db, pid, [line('content', flour, '4', 'g')]);
			expect.unreachable();
		} catch (e) {
			expect((e as ValidationError).fields['lines.0.item']).toBe('Choose an item');
		}
		expect(() => saveProductLines(db, pid, [line('packaging', choc, '1')])).toThrow(
			ValidationError
		);
		expect(() => saveProductLines(db, pid, [line('content', choc, '0')])).toThrow(ValidationError);
	});

	it('costs a pack from contents and packaging', () => {
		saveProductLines(db, pid, [
			line('content', choc, '4'),
			line('content', sugar, '4'),
			line('content', oat, '4'),
			line('packaging', box, '1')
		]);
		expect(productCost(db, pid)).toEqual({ centsPerPack: 170, incomplete: false });
	});

	it('is null with no contents', () => {
		saveProductLines(db, pid, [line('packaging', box, '1')]);
		expect(productCost(db, pid)).toBeNull();
	});

	it('cost is incomplete when a content item has no cost and no recipe cost', () => {
		const none = made('Plain', 0);
		saveProductLines(db, pid, [line('content', choc, '4'), line('content', none, '4')]);
		expect(productCost(db, pid)).toEqual({ centsPerPack: 40, incomplete: true });
	});

	it('converts a content line in batch or grams through the made item', () => {
		const dough = createItem(db, {
			name: 'Dough',
			kind: 'made',
			dimension: 'mass',
			displayUnit: 'g',
			basePerBatch: 600
		}).id;
		db.update(items).set({ avgCostCentsPerBase: 0.5 }).where(eq(items.id, dough)).run();
		saveProductLines(db, pid, [line('content', dough, '1/2', 'batch')]);
		expect(productCost(db, pid)).toEqual({ centsPerPack: 150, incomplete: false });
		saveProductLines(db, pid, [line('content', dough, '100', 'g')]);
		expect(productCost(db, pid)).toEqual({ centsPerPack: 50, incomplete: false });
	});
});
