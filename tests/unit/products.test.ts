import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/core/errors';
import {
	PRODUCT_COLORS,
	archiveProduct,
	createProduct,
	getProduct,
	listProducts,
	restoreProduct,
	setProductForSale,
	updateProduct,
	type ProductInput
} from '../../src/lib/core/products/products';

let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const input = (over: Partial<ProductInput> = {}): ProductInput => ({
	name: 'Cookie',
	priceCents: 300,
	taxable: true,
	forSale: true,
	...over
});

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

describe('products', () => {
	it('setProductForSale flips the flag', async () => {
		const p = await createProduct(db, input());
		await setProductForSale(db, p.id, false);
		expect((await getProduct(db, p.id))!.forSale).toBe(false);
		await setProductForSale(db, p.id, true);
		expect((await getProduct(db, p.id))!.forSale).toBe(true);
	});

	it('creates, updates, archives and restores', async () => {
		const p = await createProduct(db, input({ color: '#7a4a21' }));
		expect(p).toMatchObject({
			name: 'Cookie',
			priceCents: 300,
			taxable: true,
			forSale: true,
			sortOrder: 0,
			color: '#7a4a21',
			photo: null,
			archived: false
		});
		const u = await updateProduct(
			db,
			p.id,
			input({ name: 'Big Cookie', priceCents: 450, taxable: false })
		);
		expect(u).toMatchObject({ name: 'Big Cookie', priceCents: 450, taxable: false, color: null });
		await archiveProduct(db, p.id);
		expect((await getProduct(db, p.id))!.archived).toBe(true);
		expect(listProducts(db)).toEqual([]);
		expect(listProducts(db, { includeArchived: true })).toHaveLength(1);
		await restoreProduct(db, p.id);
		expect((await getProduct(db, p.id))!.archived).toBe(false);
		expect(getProduct(db, 'nope')).toBeNull();
	});

	it('refuses a duplicate name, with archived copy for an archived one', async () => {
		const p = await createProduct(db, input());
		expect(fieldsOf(async () => await createProduct(db, input({ name: '  cookie ' })))).toEqual({
			name: 'A product already has this name'
		});
		expect(() => updateProduct(db, p.id, input({ name: 'COOKIE' }))).not.toThrow();
		await archiveProduct(db, p.id);
		expect(fieldsOf(async () => await createProduct(db, input()))).toEqual({
			name: 'An archived product has this name - restore it from Archived'
		});
	});

	it('refuses a blank name and a negative price', async () => {
		expect(fieldsOf(async () => await createProduct(db, input({ name: ' ' })))).toEqual({
			name: 'Enter a name'
		});
		expect(fieldsOf(async () => await createProduct(db, input({ priceCents: -1 })))).toEqual({
			price: 'Price must be 0 or more'
		});
		expect((await createProduct(db, input({ priceCents: 0 }))).priceCents).toBe(0);
	});

	it('lists by sort order then name', async () => {
		await createProduct(db, input({ name: 'Zebra cake', sortOrder: 1 }));
		await createProduct(db, input({ name: 'Bun', sortOrder: 2 }));
		await createProduct(db, input({ name: 'Apple pie', sortOrder: 1 }));
		expect((await listProducts(db)).map((p) => p.name)).toEqual(['Apple pie', 'Zebra cake', 'Bun']);
	});

	it('only accepts a lowercase hex color or null', async () => {
		expect(fieldsOf(async () => await createProduct(db, input({ color: 'red' })))).toHaveProperty('color');
		expect(fieldsOf(async () => await createProduct(db, input({ color: '#ABCDEF' })))).toHaveProperty('color');
		expect((await createProduct(db, input({ color: '#abcdef' }))).color).toBe('#abcdef');
		expect(PRODUCT_COLORS).toHaveLength(8);
		for (const c of PRODUCT_COLORS) expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
	});
});
