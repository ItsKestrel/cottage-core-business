import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { products } from '../../src/lib/core/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { updateSettings } from '../../src/lib/core/settings';
import { getProduct, createProduct, listProducts } from '../../src/lib/core/products/products';
import { addStockByHand, stockByProduct } from '../../src/lib/core/products/stock';
import { recordLeftovers } from '../../src/lib/core/selling/leftovers';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import type Database from 'better-sqlite3';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import {
	actions as newActions,
	load as newLoad
} from '../../src/routes/(app)/products/new/+page.server';
import {
	actions as idActions,
	load as idLoad
} from '../../src/routes/(app)/products/[id]/+page.server';
import { actions as editActions } from '../../src/routes/(app)/products/[id]/edit/+page.server';
import { load as listLoad } from '../../src/routes/(app)/products/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;
const raw = () => (db as unknown as { $client: Database.Database }).$client;

beforeEach(async () => {
	db = openDb(':memory:');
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

function post(fn: unknown, values: Record<string, string>, params: Record<string, string> = {}) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)({
		request: new Request('http://localhost/products/x', { method: 'POST', body: fd }),
		params,
		locals: { user: { id: 'u' } },
		url: new URL('http://localhost/products/x')
	});
}

/** Runs an action that ends in a redirect and returns where it went. */
const saved = (p: Promise<unknown>) => redirected(p);

async function redirected(p: Promise<unknown>): Promise<string> {
	try {
		const r = await p;
		throw new Error('expected a redirect, got ' + JSON.stringify(r));
	} catch (e) {
		if (!isRedirect(e)) throw e;
		return e.location;
	}
}

describe('product actions', () => {
	it('creates a product, then saves a changed price', async () => {
		const location = await redirected(
			post(newActions.default, { name: 'Cookie', price: '3.00', taxable: 'on', forSale: 'on' })
		);
		const id = /^\/products\/([0-9a-f-]{36})$/.exec(location)![1];
		expect(await getProduct(db, id)).toMatchObject({
			name: 'Cookie',
			priceCents: 300,
			taxable: true,
			forSale: true
		});
		const r = await redirected(
			post(
				editActions.save,
				{ name: 'Cookie', price: '0.25', taxable: 'on', sortOrder: '2', color: '#b3261e' },
				{ id }
			)
		);
		expect(r).toBe(`/products/${id}`);
		expect(await getProduct(db, id)).toMatchObject({
			priceCents: 25,
			forSale: false,
			taxable: true,
			sortOrder: 2,
			color: '#b3261e'
		});
	});

	it('a bad price gives fields.price', async () => {
		const r = await post(newActions.default, { name: 'Cookie', price: 'abc' });
		expect(r.status).toBe(400);
		expect(r.data.fields.price).toBeTruthy();
		const p = await createProduct(db, { name: 'X', priceCents: 100, taxable: true, forSale: true });
		const s = await post(editActions.save, { name: 'X', price: '-1' }, { id: p.id });
		expect(s.status).toBe(400);
		expect(s.data.fields.price).toBeTruthy();
	});

	it('a duplicate name gives fields.name', async () => {
		await createProduct(db, { name: 'X', priceCents: 100, taxable: true, forSale: true });
		const r = await post(newActions.default, { name: 'x', price: '1' });
		expect(r.status).toBe(400);
		expect(r.data.fields.name).toBeTruthy();
	});

	it('archives and restores', async () => {
		const p = await createProduct(db, { name: 'X', priceCents: 100, taxable: true, forSale: true });
		expect(await saved(post(editActions.archive, {}, { id: p.id }))).toBe(`/products/${p.id}`);
		expect((await getProduct(db, p.id))!.archived).toBe(true);
		expect(await saved(post(editActions.restore, {}, { id: p.id }))).toBe(`/products/${p.id}`);
		expect((await getProduct(db, p.id))!.archived).toBe(false);
	});

	it('the new-product load works', async () => {
		const d = await (newLoad as unknown as Fn)({});
		expect(d).toBeTruthy();
	});
});

describe('new product photo', () => {
	const jpeg = () =>
		new File([readFileSync('tests/e2e/fixtures/receipt.jpg')], 'p.jpg', { type: 'image/jpeg' });
	const postFile = (file: File) => {
		const fd = new FormData();
		fd.set('name', 'Cookie');
		fd.set('price', '3.00');
		fd.set('photo', file);
		return (newActions.default as unknown as Fn)({
			request: new Request('http://localhost/products/new', { method: 'POST', body: fd })
		});
	};
	beforeEach(() => {
		process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'product-photo-'));
	});

	it('new product with a photo saves both', async () => {
		const location = await redirected(postFile(jpeg()));
		const id = /^\/products\/([0-9a-f-]{36})$/.exec(location)![1];
		expect((await getProduct(db, id))!.photo).not.toBeNull();
	});

	it('new product with a bad photo still saves and flags it', async () => {
		const bad = new File(['This is plain text, not a photo.'], 'p.jpg', { type: 'image/jpeg' });
		const location = await redirected(postFile(bad));
		expect(location).toMatch(/^\/products\/[0-9a-f-]{36}\?photoError=1$/);
		const id = /^\/products\/([0-9a-f-]{36})/.exec(location)![1];
		expect(await getProduct(db, id)).toMatchObject({ name: 'Cookie', photo: null });
	});
});

describe('product loads', () => {
	const listFor = (archived = false) =>
		(listLoad as unknown as Fn)({
			url: new URL('http://localhost/products' + (archived ? '?archived=1' : ''))
		});

	it('the list marks lowMargin using the settings threshold', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		// Packed at 50c each against a price of 100: a 50% margin.
		await addStockByHand(db, {
			productId: p.id,
			qty: 10,
			unitCostCents: 50,
			frozen: false,
			occurredAt: Date.now(),
			userId: null
		});
		let d = await listFor();
		expect(d.products[0]).toMatchObject({
			name: 'Cookie',
			lowMargin: false,
			costIncomplete: false,
			marginText: 'Margin 50%'
		});
		expect(d.products[0].costText).toBe('Cost $0.50');
		await updateSettings(db, { marginWarningPercent: 60 });
		d = await listFor();
		expect(d.products[0].lowMargin).toBe(true);
	});

	it('shows no margin until something has been packed', async () => {
		await createProduct(db, { name: 'Plain', priceCents: 100, taxable: true, forSale: false });
		const d = await listFor();
		expect(d.products[0]).toMatchObject({
			costText: 'No cost yet',
			marginText: 'Margin -',
			lowMargin: false,
			notForSale: true
		});
	});

	it('the archived list shows only archived products', async () => {
		const p = await createProduct(db, {
			name: 'Old',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		await createProduct(db, { name: 'New', priceCents: 100, taxable: true, forSale: true });
		await saved(post(editActions.archive, {}, { id: p.id }));
		expect((await listFor()).products.map((x: any) => x.name)).toEqual(['New']);
		expect((await listFor(true)).products.map((x: any) => x.name)).toEqual(['Old']);
		expect(await listProducts(db)).toHaveLength(1);
	});

	it('the [id] load shows cost and margin from the average cost of stock', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		await addStockByHand(db, {
			productId: p.id,
			qty: 10,
			unitCostCents: 50,
			frozen: false,
			occurredAt: Date.now(),
			userId: null
		});
		const d = await (idLoad as unknown as Fn)({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		});
		expect(d.costText).toBe('$0.50');
		expect(d.marginText).toBe('$0.50');
		expect(d.marginPercentText).toBe('50%');
		expect(d.product.priceInput).toBe('1.00');
	});

	it('the [id] load without any stock has no cost', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		const d = await (idLoad as unknown as Fn)({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		});
		expect(d.costText).toBeNull();
		expect(d.marginText).toBeNull();
	});
});

describe('product stock actions', () => {
	const make = async () =>
		await createProduct(db, { name: 'Cookie', priceCents: 100, taxable: true, forSale: true });
	const stock = async (id: string) => (await stockByProduct(db)).get(id)!;

	it('addStock, freeze and thaw save', async () => {
		const p = await make();
		const a = await post(idActions.addStock, { qty: '12', cost: '0.50', date: '' }, { id: p.id });
		expect(a).toMatchObject({ stock: 'addStock', saved: true });
		expect(await stock(p.id)).toMatchObject({ fresh: 12, frozen: 0, avgCostCents: 50 });
		await post(
			idActions.addStock,
			{ qty: '2', cost: '1', frozen: 'on', date: '2026-01-02' },
			{ id: p.id }
		);
		expect(await stock(p.id)).toMatchObject({ fresh: 12, frozen: 2 });
		await post(idActions.freeze, { qty: '4' }, { id: p.id });
		expect(await stock(p.id)).toMatchObject({ fresh: 8, frozen: 6 });
		await post(idActions.thaw, { qty: '1' }, { id: p.id });
		expect(await stock(p.id)).toMatchObject({ fresh: 9, frozen: 5 });
	});

	it('Counted sets the stock to the count, keeps the average and clears the flag', async () => {
		const p = await make();
		await post(idActions.addStock, { qty: '4', cost: '0.50', date: '' }, { id: p.id });
		await post(idActions.addStock, { qty: '2', cost: '1', frozen: 'on', date: '' }, { id: p.id });
		// Sold past what was there: fresh went below zero and the product needs a count.
		await db.update(products).set({ needsCountAt: 5 }).where(eq(products.id, p.id)).run();
		const before = (await stock(p.id)).avgCostCents;
		expect(
			await idLoad({ params: { id: p.id }, url: new URL('http://localhost/products/x') } as never)
		).toMatchObject({
			needsCount: true,
			count: { fresh: '4', frozen: '2' }
		});
		const r = await post(idActions.counted, { fresh: '7', frozen: '0' }, { id: p.id });
		expect(r).toMatchObject({ stock: 'counted', saved: true });
		expect(await stock(p.id)).toMatchObject({ fresh: 7, frozen: 0, avgCostCents: before });
		const loaded = (await idLoad({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		} as never)) as {
			needsCount: boolean;
			stock: { history: { text: string; voidable: boolean }[] };
		};
		expect(loaded).toMatchObject({ needsCount: false });
		const row = loaded.stock.history[0];
		expect(row.text).toMatch(/Counted: \+3 fresh, -2 frozen$/);
		expect(row.voidable).toBe(true);
	});

	it('Counted with nothing changed writes no entry and still clears the flag', async () => {
		const p = await make();
		await db.update(products).set({ needsCountAt: 5 }).where(eq(products.id, p.id)).run();
		await post(idActions.counted, { fresh: '0', frozen: '0' }, { id: p.id });
		const loaded = (await idLoad({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		} as never)) as {
			needsCount: boolean;
			stock: { history: { text: string; voidable: boolean }[] };
		};
		expect(loaded).toMatchObject({ needsCount: false });
		expect(loaded.stock.history).toEqual([]);
	});

	it('Counted refuses a count that is not a whole number', async () => {
		const p = await make();
		const r = await post(idActions.counted, { fresh: '-1', frozen: 'x' }, { id: p.id });
		expect(r.status).toBe(400);
		expect(r.data.fields).toMatchObject({ fresh: expect.any(String), frozen: expect.any(String) });
	});

	it('a write-off in the history voids through its record, with a reason', async () => {
		const p = await make();
		await post(idActions.addStock, { qty: '10', cost: '0.50', date: '' }, { id: p.id });
		await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: Date.now(),
			userId: null,
			entries: [{ productId: p.id, qty: 3, outcome: 'tossed', reason: 'Spoiled' }]
		});
		expect((await stock(p.id)).fresh).toBe(7);
		const history = async () =>
			(
				(await idLoad({
					params: { id: p.id },
					url: new URL('http://localhost/products/x')
				} as never)) as {
					stock: { history: { id: string; text: string; voidable: boolean }[] };
				}
			).stock.history;
		const off = (await history())[0];
		expect(off.text).toMatch(/Tossed \(Spoiled\): -3 fresh at \$0\.50 each$/);
		expect(off.voidable).toBe(true);
		const none = await post(idActions.voidMove, { id: off.id, reason: ' ' }, { id: p.id });
		expect(none.data.fields.reason).toBeTruthy();
		const r = await post(idActions.voidMove, { id: off.id, reason: 'Wrong day' }, { id: p.id });
		expect(r).toMatchObject({ stock: 'voidMove', saved: true });
		expect((await stock(p.id)).fresh).toBe(10);
		expect(raw().prepare('select void_reason r from write_offs').get()).toEqual({ r: 'Wrong day' });
		expect((await history()).map((h) => h.id)).not.toContain(off.id);
	});

	it('a sale row in the history is not voidable here', async () => {
		const p = await make();
		await post(idActions.addStock, { qty: '10', cost: '0.50', date: '' }, { id: p.id });
		const card = (await listPaymentTypes(db))[0].id;
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: null,
			paymentTypeId: card,
			cashReceivedCents: null,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
			userId: null
		} as never);
		const h = (
			(await idLoad({
				params: { id: p.id },
				url: new URL('http://localhost/products/x')
			} as never)) as {
				stock: { history: { text: string; voidable: boolean }[] };
			}
		).stock.history;
		expect(h[0]).toMatchObject({ voidable: false });
		expect(h[0].text).toMatch(/Sold/);
	});

	it('a bad qty returns fields.qty', async () => {
		const p = await make();
		for (const [fn, vals] of [
			[idActions.freeze, { qty: '0' }],
			[idActions.thaw, { qty: '1.5' }],
			[idActions.addStock, { qty: 'abc', cost: '1' }]
		] as const) {
			const r = await post(fn, vals, { id: p.id });
			expect(r.status).toBe(400);
			expect(r.data.fields.qty).toBeTruthy();
		}
		const c = await post(idActions.addStock, { qty: '1', cost: '-1' }, { id: p.id });
		expect(c.data.fields.unitCost).toBeTruthy();
		expect(await stock(p.id)).toMatchObject({ fresh: 0, frozen: 0 });
	});

	it('voidMove voids a hand-added row with a reason', async () => {
		const p = await make();
		await post(idActions.addStock, { qty: '12', cost: '0.50' }, { id: p.id });
		const d = await (idLoad as unknown as Fn)({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		});
		const row = d.stock.history[0];
		expect(row).toMatchObject({ voidable: true, packId: null });
		const bad = await post(idActions.voidMove, { id: row.id, reason: ' ' }, { id: p.id });
		expect(bad.status).toBe(400);
		expect(bad.data).toMatchObject({ stock: 'voidMove', fields: { reason: 'Enter a reason' } });
		const other = await createProduct(db, {
			name: 'Bar',
			priceCents: 1,
			taxable: true,
			forSale: true
		});
		const wrong = await post(idActions.voidMove, { id: row.id, reason: 'x' }, { id: other.id });
		expect(wrong.data.fields.movement).toBe('Entry not found');
		const ok = await post(idActions.voidMove, { id: row.id, reason: 'Typo' }, { id: p.id });
		expect(ok).toMatchObject({ stock: 'voidMove', saved: true });
		expect(await stock(p.id)).toMatchObject({ fresh: 0, frozen: 0, avgCostCents: 0 });
	});

	it('the load and the list show stock', async () => {
		const p = await make();
		await post(idActions.addStock, { qty: '12', cost: '0.50' }, { id: p.id });
		await post(idActions.freeze, { qty: '4' }, { id: p.id });
		const d = await (idLoad as unknown as Fn)({
			params: { id: p.id },
			url: new URL('http://localhost/products/x')
		});
		expect(d).toMatchObject({ fresh: 8, frozen: 4, costText: '$0.50' });
		expect(d.stock.history).toHaveLength(2);
		const l = await (listLoad as unknown as Fn)({ url: new URL('http://localhost/products') });
		expect(l.products[0].stockText).toBe('8 fresh · 4 frozen');
	});
});

describe('product contents form', () => {
	it('saves contents from the product form', async () => {
		const { createItem } = await import('../../src/lib/core/inventory/items');
		const { productLines } = await import('../../src/lib/core/products/contents');
		const cookie = await createItem(db, {
			name: 'Choc',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each'
		});
		const p = await createProduct(db, {
			name: 'Pack',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		const lines = [{ key: 'a', kind: 'content', itemId: cookie.id, amount: '4', unit: 'each' }];
		await saved(
			post(
				editActions.save,
				{ name: 'Pack', price: '1.00', lines: JSON.stringify(lines) },
				{ id: p.id }
			)
		);
		expect(await productLines(db, p.id)).toHaveLength(1);
		const bad = await post(
			editActions.save,
			{ name: 'Pack', price: '1.00', lines: JSON.stringify([{ ...lines[0], amount: 'x' }]) },
			{ id: p.id }
		);
		expect(bad.status).toBe(400);
		expect(bad.data.fields['lines.0.amount']).toBeTruthy();
	});

	it('leaves lines alone when the form sends none, and shows both kinds of error', async () => {
		const { createItem } = await import('../../src/lib/core/inventory/items');
		const { productLines } = await import('../../src/lib/core/products/contents');
		const cookie = await createItem(db, {
			name: 'Choc2',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each'
		});
		const p = await createProduct(db, {
			name: 'Pack2',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		const lines = [{ key: 'a', kind: 'content', itemId: cookie.id, amount: '4', unit: 'each' }];
		await saved(
			post(
				editActions.save,
				{ name: 'Pack2', price: '1.00', lines: JSON.stringify(lines) },
				{ id: p.id }
			)
		);
		await saved(post(editActions.save, { name: 'Pack2', price: '2.00' }, { id: p.id }));
		await saved(
			post(editActions.save, { name: 'Pack2', price: '2.00', lines: '{oops' }, { id: p.id })
		);
		expect(await productLines(db, p.id)).toHaveLength(1);
		const both = await post(
			editActions.save,
			{ name: 'Pack2', price: 'abc', lines: JSON.stringify([{ ...lines[0], amount: '0' }]) },
			{ id: p.id }
		);
		expect(both.data.fields.price).toBeTruthy();
		expect(both.data.fields['lines.0.amount']).toBeTruthy();
	});
});

describe('product page tabs, For sale and contents', () => {
	const url = (q = '') => new URL(`http://localhost/products/x${q}`);

	it('forSale action saves on and off', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		expect(await post(idActions.forSale, {}, { id: p.id })).toEqual({ forSaleSaved: true });
		expect((await getProduct(db, p.id))!.forSale).toBe(false);
		await post(idActions.forSale, { forSale: 'on' }, { id: p.id });
		expect((await getProduct(db, p.id))!.forSale).toBe(true);
	});

	it('forSale on an unknown product is 404', async () => {
		await expect(post(idActions.forSale, {}, { id: 'nope' })).rejects.toMatchObject({
			status: 404
		});
	});

	it('load picks the tab from the url and defaults to overview', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		const tabOf = async (q: string) =>
			((await (idLoad as unknown as Fn)({ params: { id: p.id }, url: url(q) })) as { tab: string })
				.tab;
		expect(await tabOf('')).toBe('overview');
		expect(await tabOf('?tab=nope')).toBe('overview');
		expect(await tabOf('?tab=stock')).toBe('stock');
		expect(await tabOf('?tab=history')).toBe('history');
	});

	async function withContents() {
		const { createItem } = await import('../../src/lib/core/inventory/items');
		const { saveProductLines } = await import('../../src/lib/core/products/contents');
		const { items } = await import('../../src/lib/core/db/schema');
		const mk = async (name: string, cents: number) => {
			const id = (
				await createItem(db, { name, kind: 'made', dimension: 'count', displayUnit: 'each' })
			).id;
			await db.update(items).set({ avgCostCentsPerBase: cents }).where(eq(items.id, id)).run();
			return id;
		};
		const cookie = await mk('Brown butter cookies', 80);
		const mystery = await mk('Mystery bar', 0);
		const p = await createProduct(db, {
			name: 'Box',
			priceCents: 1800,
			taxable: true,
			forSale: true
		});
		const d = (itemId: string, amount: string) => ({
			key: 'k' + itemId,
			kind: 'content' as const,
			itemId,
			amount,
			unit: 'each'
		});
		await saveProductLines(db, p.id, [d(cookie, '6'), d(mystery, '2')]);
		return { p, cookie };
	}

	it('load lists contents with each line cost, an em dash when unknown', async () => {
		const { p } = await withContents();
		const d = await (idLoad as unknown as Fn)({ params: { id: p.id }, url: url() });
		expect(d.contents).toEqual([
			{ text: '6 Brown butter cookies', costText: '$4.80' },
			{ text: '2 Mystery bar', costText: '—' }
		]);
	});

	it('load lists packaging after contents, with its cost share, and drops the form-only data', async () => {
		const { createItem } = await import('../../src/lib/core/inventory/items');
		const { saveProductLines } = await import('../../src/lib/core/products/contents');
		const { items } = await import('../../src/lib/core/db/schema');
		const mk = async (name: string, kind: 'made' | 'packaging', cents: number) => {
			const id = (await createItem(db, { name, kind, dimension: 'count', displayUnit: 'each' })).id;
			await db.update(items).set({ avgCostCentsPerBase: cents }).where(eq(items.id, id)).run();
			return id;
		};
		const cookie = await mk('Cookie', 'made', 80);
		const box = await mk('Kraft box', 'packaging', 120);
		const p = await createProduct(db, {
			name: 'Boxed',
			priceCents: 1800,
			taxable: true,
			forSale: true
		});
		const line = (key: string, kind: 'content' | 'packaging', itemId: string, amount: string) => ({
			key,
			kind,
			itemId,
			amount,
			unit: 'each'
		});
		// Packaging is saved first on purpose: the page still lists contents first.
		await saveProductLines(db, p.id, [
			line('b', 'packaging', box, '1'),
			line('a', 'content', cookie, '6')
		]);
		const d = await (idLoad as unknown as Fn)({ params: { id: p.id }, url: url() });
		expect(d.contents).toEqual([
			{ text: '6 Cookie', costText: '$4.80' },
			{ text: '1 Kraft box', costText: '$1.20' }
		]);
		expect(d.firstContentItemId).toBe(cookie);
		expect(d).not.toHaveProperty('lines');
		expect(d).not.toHaveProperty('colors');
		expect(d).not.toHaveProperty('contentChoices');
		expect(d.stock).not.toHaveProperty('summary');
		const only = await createProduct(db, {
			name: 'Only',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		await saveProductLines(db, only.id, [line('c', 'packaging', box, '1')]);
		const o = await (idLoad as unknown as Fn)({ params: { id: only.id }, url: url() });
		// With no contents there is no pack cost to share, so the line's share is unknown.
		expect(o.contents).toEqual([{ text: '1 Kraft box', costText: '—' }]);
		expect(o.firstContentItemId).toBeNull();
	});

	it('load gives firstContentItemId, or null with no contents', async () => {
		const { p, cookie } = await withContents();
		expect(
			(await (idLoad as unknown as Fn)({ params: { id: p.id }, url: url() })).firstContentItemId
		).toBe(cookie);
		const q = await createProduct(db, {
			name: 'Bare',
			priceCents: 100,
			taxable: true,
			forSale: true
		});
		expect(
			(await (idLoad as unknown as Fn)({ params: { id: q.id }, url: url() })).firstContentItemId
		).toBeNull();
	});
});
