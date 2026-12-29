// The screens' requests and links beside page loads and actions, answered without the web server.
import { eq } from 'drizzle-orm';
import { answerEndpoint, type EndpointContext } from '../../src/lib/backend/endpoints';
import { products, recipes } from '../../src/lib/core/db/schema';
import { findOrCreateCustomer } from '../../src/lib/core/orders/customers';
import { savePhoto } from '../../src/lib/core/photos';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { createProduct } from '../../src/lib/core/products/products';
import { openTestDb } from './helpers/db';
import { QUINN } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GONE = '00000000-0000-4000-8000-000000000000';

let ctx: EndpointContext;
beforeEach(async () => {
	ctx = {
		db: await openTestDb(),
		files: memoryFiles(),
		user: QUINN,
		fetch: () => Promise.reject(new Error('no network'))
	};
});

const ask = (path: string, init?: RequestInit) =>
	answerEndpoint(new Request(new URL(path, 'http://localhost'), init), ctx);
const bytesOf = async (r: Response | null) => new Uint8Array(await r!.arrayBuffer());

it('answers a scanned barcode', async () => {
	const res = await ask('/inventory/barcode?code=4006381333931&lookup=0');
	expect(res!.status).toBe(200);
	expect(await res!.json()).toEqual({ code: '4006381333931', known: null, name: null });
});

it('finds past customers', async () => {
	await findOrCreateCustomer(ctx.db, { name: 'Lee Park', phone: '555-0100' });
	const res = await ask('/orders/customers?q=lee');
	expect(await res!.json()).toEqual({
		customers: [{ name: 'Lee Park', phone: '555-0100', email: '', notes: '', lastOrderText: '' }]
	});
	expect(res!.headers.get('cache-control')).toBe('no-store');
});

it('makes a CSV with a file name', async () => {
	const res = await ask('/reports/export/expenses?p=month&d=2026-12-01');
	expect(res!.status).toBe(200);
	expect(res!.headers.get('content-type')).toBe('text/csv; charset=utf-8');
	expect(res!.headers.get('content-disposition')).toMatch(/^attachment; filename=".+\.csv"$/);
});

it('an unknown export kind is a 404', async () => {
	expect((await ask('/reports/export/secrets'))!.status).toBe(404);
});

it('sends a product photo', async () => {
	const { id } = await createProduct(ctx.db, {
		name: 'Cookie',
		priceCents: 250,
		taxable: true,
		forSale: true
	});
	const photo = await savePhoto(ctx.files, 'product', id, JPEG);
	await ctx.db.update(products).set({ photo }).where(eq(products.id, id)).run();
	const res = await ask(`/products/${id}/photo`);
	expect(res!.headers.get('content-type')).toBe('image/jpeg');
	expect(await bytesOf(res)).toEqual(JPEG);
});

it('sends a recipe photo, on its own page and on Make', async () => {
	const id = crypto.randomUUID();
	const photo = await savePhoto(ctx.files, 'recipe', id, JPEG);
	await ctx.db
		.insert(recipes)
		.values({
			id,
			name: 'Scones',
			nameKey: 'scones',
			yieldCount: 8,
			photo,
			createdAt: 1,
			updatedAt: 1
		})
		.run();
	for (const path of [`/recipes/${id}/photo`, `/make/${id}/photo`])
		expect(await bytesOf(await ask(path)), path).toEqual(JPEG);
});

it('sends a receipt photo', async () => {
	const { id } = await recordExpense(
		ctx.db,
		ctx.files,
		{
			spentOn: '2026-12-01',
			amountCents: 500,
			categoryId: (await listExpenseCategories(ctx.db))[0].id,
			payee: 'Corner shop',
			lines: [],
			receipt: JPEG,
			userId: null
		},
		{ timeZone: 'UTC' }
	);
	const res = await ask(`/expenses/${id}/receipt`);
	expect(res!.headers.get('content-type')).toBe('image/jpeg');
	expect(await bytesOf(res)).toEqual(JPEG);
});

it('a missing photo or receipt is a 404', async () => {
	for (const path of ['products', 'recipes', 'make'])
		expect((await ask(`/${path}/${GONE}/photo`))!.status, path).toBe(404);
	expect((await ask(`/expenses/${GONE}/receipt`))!.status).toBe(404);
});

it('takes the sales waiting on the device', async () => {
	const res = await ask('/sell/sync', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ops: [] })
	});
	expect(res!.status).toBe(200);
	expect(await res!.json()).toEqual({ results: [] });
});

it('refuses sales from someone who may not sell', async () => {
	ctx = { ...ctx, user: { ...QUINN, areas: ['kitchen'] } };
	const res = await ask('/sell/sync', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ops: [] })
	});
	expect(res!.status).toBe(403);
});

it('any other path or method is null', async () => {
	for (const path of ['/health', '/settings/backup/download/x', '/orders', '/sell/sync'])
		expect(await ask(path), path).toBeNull();
	expect(await ask('/orders/customers', { method: 'POST' })).toBeNull();
});
