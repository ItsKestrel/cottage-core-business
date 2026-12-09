import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRedirect } from '@sveltejs/kit';
import { createOwner } from '../../src/lib/server/users';
import { createProduct, getProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createItem } from '../../src/lib/core/inventory/items';

let db: AppDb;
let files = memoryFiles();
import { actions, load } from '../../src/routes/(app)/products/[id]/edit/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { testEvent } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';

type Fn = (e: unknown) => Promise<any>;

beforeEach(async () => {
	db = openDb(':memory:');
	files = memoryFiles();
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

const make = async () =>
	await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true });

function post(fn: unknown, values: Record<string, string>, id: string) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)(
		testEvent({ db, url: `/products/${id}/edit?/x`, params: { id }, files, formData: fd })
	);
}

async function redirectOf(p: Promise<unknown>): Promise<{ status: number; location: string }> {
	try {
		await p;
	} catch (e) {
		if (isRedirect(e)) return { status: e.status, location: e.location };
		throw e;
	}
	throw new Error('expected a redirect');
}

describe('edit product page', () => {
	it('edit load returns the product, lines and choices', async () => {
		const p = await make();
		const d = await (load as unknown as Fn)(
			testEvent({ db, url: `/products/${p.id}/edit`, params: { id: p.id } })
		);
		expect(d.product).toEqual({
			id: p.id,
			name: 'Cookie',
			priceInput: '3.00',
			taxable: true,
			forSale: true,
			sortOrder: '0',
			color: '',
			archived: false,
			hasPhoto: false
		});
		expect(d.lines).toEqual([]);
		expect(d.colors.length).toBeGreaterThan(0);
		expect(d.contentChoices).toEqual([]);
		expect(d.packagingChoices).toEqual([]);
	});

	it('edit save redirects to the product page', async () => {
		const p = await make();
		const r = await redirectOf(post(actions.save, { name: 'Cookie', price: '4.00' }, p.id));
		expect(r).toEqual({ status: 303, location: `/products/${p.id}` });
		expect((await getProduct(db, p.id))!.priceCents).toBe(400);
	});

	it('edit save with a blank price fails and keeps every value', async () => {
		const p = await make();
		const r = await post(actions.save, { name: 'Cookie', price: '', sortOrder: '7' }, p.id);
		expect(r.status).toBe(400);
		expect(r.data.fields.price).toBeTruthy();
		expect(r.data.values.sortOrder).toBe('7');
		expect((await getProduct(db, p.id))!.sortOrder).toBe(0);
	});

	it('edit archive then restore redirect back', async () => {
		const p = await make();
		const back = { status: 303, location: `/products/${p.id}` };
		expect(await redirectOf(post(actions.archive, {}, p.id))).toEqual(back);
		expect((await getProduct(db, p.id))!.archived).toBe(true);
		expect(await redirectOf(post(actions.restore, {}, p.id))).toEqual(back);
		expect((await getProduct(db, p.id))!.archived).toBe(false);
	});

	it('edit load always gives the stock average (null when none), contents or not', async () => {
		const p = await make();
		expect(
			(
				await (load as unknown as Fn)(
					testEvent({ db, url: `/products/${p.id}/edit`, params: { id: p.id } })
				)
			).stockAvgCents
		).toBeNull();
		await addStockByHand(db, {
			productId: p.id,
			qty: 10,
			unitCostCents: 50,
			frozen: false,
			occurredAt: Date.now(),
			userId: null
		});
		expect(
			(
				await (load as unknown as Fn)(
					testEvent({ db, url: `/products/${p.id}/edit`, params: { id: p.id } })
				)
			).stockAvgCents
		).toBe(50);
		const made = await createItem(db, {
			name: 'Choc',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each'
		});
		const lines = [{ key: 'a', kind: 'content', itemId: made.id, amount: '1', unit: 'each' }];
		await redirectOf(
			post(actions.save, { name: 'Cookie', price: '3.00', lines: JSON.stringify(lines) }, p.id)
		);
		expect(
			(
				await (load as unknown as Fn)(
					testEvent({ db, url: `/products/${p.id}/edit`, params: { id: p.id } })
				)
			).stockAvgCents
		).toBe(50);
	});
});

describe('edit product photo', () => {
	const jpeg = () =>
		new File([readFileSync('tests/e2e/fixtures/receipt.jpg')], 'p.jpg', { type: 'image/jpeg' });
	const saveWith = (id: string, file: File) => {
		const fd = new FormData();
		fd.set('name', 'Cookie');
		fd.set('price', '3.00');
		fd.set('photo', file);
		return (actions.save as unknown as Fn)(
			testEvent({ db, url: `/products/${id}/edit?/save`, params: { id }, files, formData: fd })
		);
	};
	beforeEach(() => {
		process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'edit-photo-'));
	});

	it('save with a valid photo saves it, and removePhoto clears it', async () => {
		const p = await make();
		expect((await redirectOf(saveWith(p.id, jpeg()))).location).toBe(`/products/${p.id}`);
		expect((await getProduct(db, p.id))!.photo).not.toBeNull();
		await post(actions.removePhoto, {}, p.id);
		expect((await getProduct(db, p.id))!.photo).toBeNull();
	});

	it('save with a refused photo still saves the product and flags it', async () => {
		const p = await make();
		const bad = new File(['not a photo'], 'p.jpg', { type: 'image/jpeg' });
		const r = await redirectOf(saveWith(p.id, bad));
		expect(r).toEqual({ status: 303, location: `/products/${p.id}?photoError=1` });
		expect((await getProduct(db, p.id))!.photo).toBeNull();
	});
});
