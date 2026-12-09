import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRedirect } from '@sveltejs/kit';
import { count } from 'drizzle-orm';
import { createOwner } from '../../src/lib/server/users';
import { expenses } from '../../src/lib/core/db/schema';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { getExpense, recordExpense, voidExpense } from '../../src/lib/core/expenses/expenses';
import { barcodesFor, findByBarcode } from '../../src/lib/core/inventory/barcodes';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { stockByProduct } from '../../src/lib/core/products/stock';
import { businessDate } from '../../src/lib/dates';
import { createEvent } from '../../src/lib/core/events/events';
import { createOrder } from '../../src/lib/core/orders/orders';
import { cancelOrder } from '../../src/lib/core/orders/payments';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/(app)/expenses/new/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { QUINN, testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

let ownerId: string;
let dataDir: string;
let flour: { id: string; pkg: string };

const cat = async (name: string) =>
	(await listExpenseCategories(db)).find((c) => c.name === name)!.id;

function today(): string {
	const d = businessDate(new Date(), 'UTC');
	return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

function post(values: Record<string, string>, receipt?: File) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	if (receipt) fd.set('receipt', receipt);
	return (actions.default as unknown as Fn)(
		testEvent({
			db,
			url: '/expenses/new',
			user: { ...QUINN, id: ownerId },
			files: serverFiles(dataDir),
			formData: fd
		})
	);
}

/** Runs the action and returns the redirect location, failing if it did not redirect. */
async function saved(values: Record<string, string>, receipt?: File): Promise<string> {
	try {
		const r = await post(values, receipt);
		throw new Error('expected a redirect, got ' + JSON.stringify(r));
	} catch (e) {
		if (!isRedirect(e)) throw e;
		expect(e.status).toBe(303);
		return e.location;
	}
}

const idFrom = (location: string) => /^\/expenses\/([0-9a-f-]{36})\?saved=1$/.exec(location)![1];

const page = (query = '') =>
	(load as unknown as Fn)(testEvent({ db, url: '/expenses/new' + query }));

beforeEach(async () => {
	db = openDb(':memory:');
	dataDir = mkdtempSync(join(tmpdir(), 'expense-new-'));
	process.env.DATA_DIR = dataDir;
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	const item = await createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	flour = { id: item.id, pkg: (await addPackage(db, item.id, { size: 25, unit: 'lb' })).id };
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	delete process.env.DATA_DIR;
});

describe('add expense action', () => {
	it('saves a simple expense and redirects to it', async () => {
		const location = await saved({
			spentOn: '',
			amount: '12.50',
			categoryId: await cat('Equipment'),
			payee: 'Target'
		});
		const e = (await getExpense(db, idFrom(location)))!;
		expect(e.amountCents).toBe(1250);
		expect(e.payee.name).toBe('Target');
		expect(e.lines).toHaveLength(1);
		expect(e.lines[0].categoryName).toBe('Equipment');
	});

	it('saves an itemized expense and spreads the tax onto the line', async () => {
		const location = await saved({
			amount: '13.29',
			payee: 'Costco',
			adjustment: '0.80',
			linesJson: JSON.stringify([
				{ kind: 'stock', itemId: flour.id, packageId: flour.pkg, count: '1', price: '12.49' }
			])
		});
		const e = (await getExpense(db, idFrom(location)))!;
		expect(e.lines).toHaveLength(1);
		expect(e.lines[0]).toMatchObject({ lineCents: 1249, allocatedCents: 1329, count: 1 });
		expect(e.adjustmentCents).toBe(80);
	});

	it('saves with a blank amount and takes the items total', async () => {
		const location = await saved({
			amount: '',
			payee: 'Costco',
			linesJson: JSON.stringify([
				{ kind: 'stock', itemId: flour.id, packageId: flour.pkg, count: '1', price: '12.49' }
			])
		});
		expect(location).toMatch(/^\/expenses\/[0-9a-f-]{36}\?saved=1$/);
		expect(await getExpense(db, idFrom(location))).toMatchObject({
			amountCents: 1249,
			businessCents: 1249
		});
	});

	it('saves a new item and size typed on a line', async () => {
		const location = await saved({
			amount: '4.00',
			payee: 'Walmart',
			linesJson: JSON.stringify([
				{
					kind: 'stock',
					newItem: { name: 'Sugar', kind: 'ingredient' },
					newPackage: { size: '4', unit: 'lb' },
					count: '2',
					price: '1.75'
				},
				{
					kind: 'other',
					description: 'Paper towels',
					categoryId: await cat('Supplies'),
					amount: '.5'
				}
			])
		});
		const e = (await getExpense(db, idFrom(location)))!;
		expect(e.lines.map((l) => [l.itemName, l.packageLabel, l.lineCents])).toEqual([
			['Sugar', '4 lb', 350],
			[null, null, 50]
		]);
	});

	it('rejects an amount typed with a comma', async () => {
		const r = await post({ amount: '4,99', categoryId: await cat('Equipment'), payee: 'Target' });
		expect(r.status).toBe(400);
		expect(r.data.fields.amount).toMatch(/like 4.99/);
		expect(r.data.values.amount).toBe('4,99');
	});

	it('maps a bad line price to that line', async () => {
		const r = await post({
			amount: '10',
			payee: 'Costco',
			adjustment: '-1.5x',
			linesJson: JSON.stringify([
				{ kind: 'other', description: 'Tape', categoryId: await cat('Supplies'), amount: '2' },
				{ kind: 'stock', itemId: flour.id, packageId: flour.pkg, count: '1', price: '4.999' }
			])
		});
		expect(r.status).toBe(400);
		expect(r.data.fields['lines.1.price']).toBe('Enter an amount like 4.99');
		expect(r.data.fields.adjustment).toBe('Enter an amount like 4.99');
		expect(r.data.fields['lines.0.amount']).toBeUndefined();
	});

	it('rejects malformed lines', async () => {
		for (const linesJson of ['{', '{}', '[{"kind":"stock","count":"1"}]', '[null]']) {
			const r = await post({ amount: '10', payee: 'Costco', linesJson });
			expect(r.status).toBe(400);
			expect(r.data.fields.lines).toBe('Something went wrong with the items - try again');
			expect(r.data.values.linesJson).toBe(linesJson);
		}
	});

	it('rejects a text file as the receipt and keeps the typed values', async () => {
		const r = await post(
			{ amount: '12.50', categoryId: await cat('Equipment'), payee: 'Target', note: 'Mixer' },
			new File(['not a photo at all'], 'receipt.jpg', { type: 'image/jpeg' })
		);
		expect(r.status).toBe(400);
		expect(r.data.fields.receipt).toBe('Choose a photo (JPEG, PNG, WebP or HEIC)');
		expect(r.data.values).toMatchObject({ payee: 'Target', amount: '12.50', note: 'Mixer' });
	});

	it('rejects a photo over 10 MB without reading it', async () => {
		const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.jpg', {
			type: 'image/jpeg'
		});
		const r = await post(
			{ amount: '12.50', categoryId: await cat('Equipment'), payee: 'Target' },
			big
		);
		expect(r.status).toBe(400);
		expect(r.data.fields.receipt).toBe('Photo must be 10 MB or less');
		expect(await getExpenseCount()).toBe(0);
	});

	it('stores a receipt photo and treats an empty file as none', async () => {
		const withPhoto = await saved(
			{ amount: '3', categoryId: await cat('Equipment'), payee: 'Target' },
			new File([JPEG], 'r.jpg', { type: 'image/jpeg' })
		);
		expect((await getExpense(db, idFrom(withPhoto)))!.receiptMime).toBe('image/jpeg');
		expect(readdirSync(join(dataDir, 'receipts'))).toHaveLength(1);

		const empty = await saved(
			{ amount: '3', categoryId: await cat('Equipment'), payee: 'Target' },
			new File([], '', { type: 'application/octet-stream' })
		);
		expect((await getExpense(db, idFrom(empty)))!.receiptFile).toBeNull();
	});

	it('requires a category for a simple expense', async () => {
		const r = await post({ amount: '5', payee: 'Target' });
		expect(r.status).toBe(400);
		expect(r.data.fields.category).toBe('Choose a category');
		expect(existsSync(join(dataDir, 'receipts'))).toBe(false);
	});
});

describe('correcting an expense', () => {
	async function original(receipt = false) {
		return (
			await recordExpense(
				db,
				serverFiles(dataDir),
				{
					spentOn: '2026-01-05',
					amountCents: 2000,
					categoryId: null,
					payee: 'Costco',
					lines: [
						{
							kind: 'stock',
							itemId: flour.id,
							packageId: flour.pkg,
							count: 2,
							priceEachCents: 1000
						}
					],
					receipt: receipt ? JPEG : null,
					userId: null
				},
				{ timeZone: 'UTC' }
			)
		).id;
	}

	const correction = (id: string, replaceReason: string) => ({
		spentOn: '2026-01-05',
		amount: '18.00',
		payee: 'Costco',
		linesJson: JSON.stringify([
			{ kind: 'stock', itemId: flour.id, packageId: flour.pkg, count: '2', price: '9.00' }
		]),
		replaces: id,
		replaceReason
	});

	it('shows what is being corrected only with replace=1 on a live expense', async () => {
		const id = await original();
		expect((await page(`?from=${id}&replace=1`)).replacing).toEqual({
			id,
			date: 'Jan 5, 2026',
			payeeName: 'Costco',
			future: false
		});
		expect((await page(`?from=${id}`)).replacing).toBeNull();
		await voidExpense(db, id, 'Typo', Date.now());
		expect((await page(`?from=${id}&replace=1`)).replacing).toBeNull();
	});

	it('saves the correction, voids the original and carries its receipt over', async () => {
		const id = await original(true);
		const location = await saved(correction(id, 'Wrong price'));
		const newId = idFrom(location);
		expect(await getExpense(db, id)).toMatchObject({ voided: true, voidReason: 'Wrong price' });
		expect(await getExpense(db, newId)).toMatchObject({
			spentOn: '2026-01-05',
			amountCents: 1800,
			voided: false,
			receiptFile: `${newId}.jpg`
		});
	});

	it('needs a reason and changes nothing without one', async () => {
		const id = await original();
		const r = await post(correction(id, ' '));
		expect(r.status).toBe(400);
		expect(r.data.fields.replaceReason).toBe('Give a reason for the correction');
		expect(r.data.values).toMatchObject({ replaces: id, replaceReason: '' });
		expect((await getExpense(db, id))!.voided).toBe(false);
		expect(await getExpenseCount()).toBe(1);
	});

	it('refuses to replace an expense that was already voided', async () => {
		const id = await original();
		await voidExpense(db, id, 'Typo', Date.now());
		const r = await post(correction(id, 'Wrong price'));
		expect(r.status).toBe(400);
		expect(r.data.fields.replaces).toBe('This expense was already voided');
		expect(await getExpenseCount()).toBe(1);
	});
});

async function getExpenseCount(): Promise<number> {
	return (await db.select({ n: count() }).from(expenses).get())!.n;
}

describe('add expense load', () => {
	it('lists what the form needs', async () => {
		const data = await page();
		expect(data.today).toBe(today());
		expect(data.currency).toBe('USD');
		expect(data.prefill).toBeNull();
		expect(data.categories.map((c: { name: string }) => c.name)).toContain('Equipment');
		expect(data.paymentMethods).toEqual(['Cash', 'Card', 'Check', 'Bank transfer']);
		expect(data.items).toEqual([
			{
				id: flour.id,
				name: 'Flour',
				kind: 'ingredient',
				units: expect.arrayContaining([{ id: 'lb', label: 'lb' }])
			}
		]);
		expect(data.items[0].units[0].id).toBe('lb');
		expect(data.packages).toEqual([
			{
				id: flour.pkg,
				itemId: flour.id,
				label: '25 lb',
				needsSize: false,
				// For the price per unit in a row's sheet.
				size: expect.closeTo(25, 6),
				unit: 'lb'
			}
		]);
	});

	it('remembers payees, payment methods and prices', async () => {
		await recordExpense(
			db,
			serverFiles(dataDir),
			{
				spentOn: '',
				amountCents: 1249,
				categoryId: null,
				payee: '  Costco  Wholesale',
				paymentMethod: 'Venmo',
				lines: [
					{
						kind: 'stock',
						itemId: flour.id,
						packageId: flour.pkg,
						count: 1,
						priceEachCents: 1249
					}
				],
				userId: null
			},
			{ timeZone: 'UTC' }
		);
		const data = await page();
		expect(data.payees).toEqual([
			{ id: expect.any(String), name: 'Costco Wholesale', key: 'costco wholesale' }
		]);
		expect(data.paymentMethods).toEqual(['Cash', 'Card', 'Check', 'Bank transfer', 'Venmo']);
		expect(data.prices).toEqual(
			expect.arrayContaining([
				{ packageId: flour.pkg, payeeId: data.payees[0].id, priceEachCents: 1249 },
				{ packageId: flour.pkg, payeeId: null, priceEachCents: 1249 }
			])
		);
	});

	it('prefills from an earlier, voided expense keeping its date', async () => {
		const { id } = await recordExpense(
			db,
			serverFiles(dataDir),
			{
				spentOn: '2026-01-05',
				amountCents: 2000,
				categoryId: null,
				payee: 'Costco',
				paymentMethod: 'Card',
				note: 'Big trip',
				adjustmentCents: -10,
				lines: [
					{
						kind: 'stock',
						itemId: flour.id,
						packageId: flour.pkg,
						count: 2,
						priceEachCents: 499
					},
					{
						kind: 'other',
						description: 'Foil',
						categoryId: await cat('Supplies'),
						amountCents: 305
					}
				],
				userId: null
			},
			{ timeZone: 'UTC' }
		);
		await voidExpense(db, id, 'Typo', Date.now());
		const data = await page('?from=' + id);
		expect(data.prefill).toEqual({
			for: '',
			spentOn: '2026-01-05',
			amount: '20.00',
			categoryId: '',
			payee: 'Costco',
			paymentMethod: 'Card',
			note: 'Big trip',
			adjustment: '-0.10',
			lines: [
				{ kind: 'stock', itemId: flour.id, packageId: flour.pkg, count: '2', price: '4.99' },
				{ kind: 'other', description: 'Foil', categoryId: await cat('Supplies'), amount: '3.05' }
			]
		});
	});

	it('prefills a simple expense with its category and no lines', async () => {
		const { id } = await recordExpense(
			db,
			serverFiles(dataDir),
			{
				spentOn: '',
				amountCents: 1250,
				categoryId: await cat('Equipment'),
				payee: 'Target',
				lines: [],
				userId: null
			},
			{ timeZone: 'UTC' }
		);
		const data = await page('?from=' + id);
		expect(data.prefill).toMatchObject({
			amount: '12.50',
			categoryId: await cat('Equipment'),
			adjustment: '',
			paymentMethod: '',
			lines: []
		});
	});

	it('ignores an unknown ?from id', async () => {
		expect((await page('?from=nope')).prefill).toBeNull();
	});

	it('passes barcodes through and drops an 11th', async () => {
		const ean = (body: string) => {
			let sum = 0;
			for (let i = 0; i < body.length; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
			return body + String((10 - (sum % 10)) % 10);
		};
		const codes = Array.from({ length: 11 }, (_, n) => ean(`50000000${String(1000 + n)}`));
		await saved({
			amount: '12.49',
			payee: 'Costco',
			linesJson: JSON.stringify([
				{
					kind: 'stock',
					itemId: flour.id,
					packageId: flour.pkg,
					count: '1',
					price: '12.49',
					barcodes: [...codes, 42, 'x'.repeat(65)]
				}
			])
		});
		expect((await barcodesFor(db, [flour.pkg])).get(flour.pkg)).toHaveLength(10);
		expect(await findByBarcode(db, codes[10])).toBeNull();
	});

	it('saves a resale line', async () => {
		const mug = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const location = await saved({
			amount: '20.00',
			payee: 'Wholesaler',
			linesJson: JSON.stringify([{ kind: 'resale', productId: mug.id, count: '10', price: '2.00' }])
		});
		const e = (await getExpense(db, idFrom(location)))!;
		expect(e.lines[0]).toMatchObject({ kind: 'resale', count: 10, lineCents: 2000 });
		expect((await stockByProduct(db)).get(mug.id)).toMatchObject({ fresh: 10, avgCostCents: 200 });
	});

	it('offers only products with no content lines to resale', async () => {
		const mug = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const data = await page();
		expect(data.products).toEqual([{ id: mug.id, name: 'Mug' }]);
	});

	it('a correction still offers the archived product its line bought', async () => {
		const mug = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const old = await createProduct(db, {
			name: 'Vase',
			priceCents: 900,
			taxable: true,
			forSale: true
		});
		const location = await saved({
			amount: '20.00',
			payee: 'Wholesaler',
			linesJson: JSON.stringify([{ kind: 'resale', productId: old.id, count: '10', price: '2.00' }])
		});
		await archiveProduct(db, old.id);
		expect((await page()).products).toEqual([{ id: mug.id, name: 'Mug' }]);
		const data = await page(`?from=${idFrom(location)}&replace=1`);
		expect(data.products).toEqual([
			{ id: mug.id, name: 'Mug' },
			{ id: old.id, name: 'Vase (archived)' }
		]);
	});
});

describe('what an expense is for', () => {
	const daysFrom = (n: number) =>
		new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
	const order = async (name: string, status?: 'confirmed') =>
		await createOrder(
			db,
			{
				customer: { name },
				dueDate: daysFrom(3),
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [],
				status
			},
			null,
			Date.now()
		);

	it('offers events from the last 30 days on and open orders', async () => {
		await createEvent(db, { name: 'Old fair', date: daysFrom(-31) });
		const recent = await createEvent(db, { name: 'Recent fair', date: daysFrom(-30) });
		const soon = await createEvent(db, { name: 'Soon fair', date: daysFrom(5) });
		const open = await order('Jane Doe', 'confirmed');
		const gone = await order('Gone');
		await cancelOrder(db, gone.id, null, null, Date.now());
		const data = await page();
		expect(data.forOptions.events.map((o: { value: string }) => o.value)).toEqual([
			`event:${recent.id}`,
			`event:${soon.id}`
		]);
		expect(data.forOptions.orders).toEqual([
			{ value: `order:${open.id}`, label: expect.stringMatching(/^#1 Jane Doe · /) }
		]);
	});

	it('saves the order it was for, and a copy keeps it', async () => {
		const o = await order('Jane Doe');
		const id = idFrom(
			await saved({
				amount: '8.00',
				categoryId: await cat('Packaging'),
				payee: 'Store',
				for: `order:${o.id}`
			})
		);
		expect(await getExpense(db, id)).toMatchObject({ orderId: o.id, eventId: null });
		expect((await page('?from=' + id)).prefill.for).toBe(`order:${o.id}`);
	});

	it('refuses an event that does not exist', async () => {
		const r = await post({
			amount: '8.00',
			categoryId: await cat('Packaging'),
			payee: 'Store',
			for: 'event:nope'
		});
		expect(r.status).toBe(400);
		expect(r.data.fields.eventId).toBe('Event not found');
		expect(r.data.values.for).toBe('event:nope');
	});
});
