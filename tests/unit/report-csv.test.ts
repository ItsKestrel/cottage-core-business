import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { writeOffs } from '../../src/lib/core/db/schema';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, recordGiveaway, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { recordPayment, voidPayment } from '../../src/lib/core/orders/payments';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { createEvent } from '../../src/lib/core/events/events';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense, type ExpenseInput } from '../../src/lib/core/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { channelSummary } from '../../src/lib/core/reports/channels';
import { CSV_KINDS, csvFor } from '../../src/lib/core/reports/csv';
import { createLot, writeOffLot } from '../../src/lib/core/kitchen/lots';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { GET } from '../../src/routes/(app)/reports/export/[kind]/+server';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const week = { from: '2026-11-23', to: '2026-11-29' };

let dir: string;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	dir = mkdtempSync(join(tmpdir(), 'csv-'));
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const HEADERS: Record<(typeof CSV_KINDS)[number], string> = {
	sales:
		'date,time,sale_id,event,payment_type,product,qty,list_price,discount,charged,tax,cost,voided',
	'all-sales':
		'date,time,channel,reference,event_or_customer,payment_type,product,qty,list_price,discount,charged,tax,cost,voided',
	'order-payments': 'date,order_number,customer,kind,amount,payment_type,tax_share,voided',
	orders: 'pickup_date,order_number,customer,total,tax,cost,profit',
	expenses: 'date,payee,category,description,item,amount,business_amount,tagged_to,voided',
	purchases: 'date,item,qty,unit,amount,unit_cost,payee',
	tax: 'date,source,tax,sales_before_tax',
	waste: 'date,kind,product_or_item,qty,cost,retail_value,event,reason,voided'
};

const lines = (body: string) => body.split('\r\n').filter(Boolean);

const cookie = async () =>
	await createProduct(db, { name: 'Cookie', priceCents: 500, taxable: false, forSale: true });

const sell = async (
	id: string,
	productId: string,
	eventId: string | null = null,
	at = '2026-11-24'
) =>
	await recordSale(db, {
		id,
		occurredAt: new Date(`${at}T14:30:00Z`).getTime(),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId, qty: 2, discount: null }],
		userId: null
	});

const order = async (cents: number, taxable = true) =>
	await createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: '2026-11-25',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{
					kind: 'custom',
					description: 'Cake',
					qty: 1,
					priceCents: cents,
					recipeId: null,
					taxable,
					discount: null
				}
			],
			status: 'confirmed'
		},
		null,
		NOON('2026-11-18')
	);

const pay = async (
	orderId: string,
	kind: 'deposit' | 'payment' | 'refund',
	cents: number,
	on: string
) =>
	await recordPayment(db, {
		orderId,
		kind,
		amountCents: cents,
		paymentTypeId: card,
		paidOn: on,
		userId: null,
		now: NOON('2026-11-30')
	});

const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

const spend = async (input: Partial<ExpenseInput>) =>
	await recordExpense(
		db,
		memoryFiles(),
		{
			spentOn: '2026-11-25',
			amountCents: 1000,
			categoryId: await cat('Ingredients'),
			payee: 'Costco',
			lines: [],
			userId: null,
			...input
		},
		{ timeZone: 'UTC', now: NOON('2026-11-26') }
	);

describe('csvFor headers and names', () => {
	it.each(CSV_KINDS)('%s has its column header and a dated name', async (kind) => {
		const { filename, body } = await csvFor(db, kind, week);
		expect(lines(body)[0]).toBe(HEADERS[kind]);
		expect(filename).toBe(`${kind}-2026-11-23-to-2026-11-29.csv`);
	});
});

describe('sales csv', () => {
	it('has one row per line and keeps a voided sale marked yes', async () => {
		const p = await cookie();
		const ev = await createEvent(db, {
			name: 'Market, Sat',
			date: '2026-11-24',
			boothFeeCents: null
		});
		await sell('s1', p.id, ev.id);
		await sell('s2', p.id);
		await voidSale(db, 's2', 'Oops', NOON('2026-11-25'));
		const rows = lines((await csvFor(db, 'sales', week)).body).slice(1);
		expect(rows).toEqual([
			'2026-11-24,14:30,s1,"Market, Sat",Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,',
			'2026-11-24,14:30,s2,,Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,yes'
		]);
	});
});

describe('all-sales csv', () => {
	it('adds up to the Sales report', async () => {
		const p = await cookie();
		const ev = await createEvent(db, {
			name: 'Market, Sat',
			date: '2026-11-24',
			boothFeeCents: null
		});
		await sell('s1', p.id, ev.id);
		await sell('s2', p.id);
		await voidSale(db, 's2', 'Oops', NOON('2026-11-25'));
		const o = await order(10000, false);
		await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		await pay(o.id, 'refund', 500, '2026-11-26');
		const rows = lines((await csvFor(db, 'all-sales', week)).body);
		expect(rows[0]).toBe(HEADERS['all-sales']);
		const cells = rows.slice(1).map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
		expect(rows).toContain(
			'2026-11-24,14:30,booth,s1,"Market, Sat",Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,'
		);
		expect(rows).toContain(
			'2026-11-24,14:30,booth,s2,,Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,yes'
		);
		expect(rows).toContain(
			`2026-11-25,12:00,order,${o.number},Jane Doe,,Cake,1,100.00,0.00,100.00,0.00,0.00,`
		);
		expect(rows).toContain(`2026-11-26,,order refund,${o.number},Jane Doe,,,,,,-5.00,,,`);
		expect(cells.map((c) => c[0])).toEqual([...cells.map((c) => c[0])].sort());
		const live = cells.filter((c) => c[13] !== 'yes');
		const sum = (col: number) => live.reduce((n, c) => n + Number(c[col] || 0), 0);
		const total = (await channelSummary(db, week)).total;
		expect(sum(10)).toBeCloseTo(total.salesCents / 100, 2);
		expect(sum(12)).toBeCloseTo(total.cogsCents / 100, 2);
	});
});

describe('sales csv charged', () => {
	it('is before tax when tax is included in the price', async () => {
		await updateSettings(db, {
			businessName: 'B',
			currency: 'USD',
			timezone: 'UTC',
			taxMode: 'included',
			taxRateBps: 700
		});
		const p = await createProduct(db, {
			name: 'Pie',
			priceCents: 535,
			taxable: true,
			forSale: true
		});
		await sell('s1', p.id);
		// 2 x $5.35 = $10.70 paid, of which $0.70 is tax: charged before tax is $10.00.
		expect(lines((await csvFor(db, 'sales', week)).body).slice(1)).toEqual([
			'2026-11-24,14:30,s1,,Card,Pie,2,5.35,0.00,10.00,0.70,0.00,'
		]);
	});

	it('is the charged amount when tax is added on top', async () => {
		const p = await createProduct(db, {
			name: 'Pie',
			priceCents: 500,
			taxable: true,
			forSale: true
		});
		await sell('s1', p.id);
		expect(lines((await csvFor(db, 'sales', week)).body).slice(1)).toEqual([
			'2026-11-24,14:30,s1,,Card,Pie,2,5.00,0.00,10.00,0.70,0.00,'
		]);
	});
});

describe('quoting', () => {
	it('quotes a reason with a comma and a newline', async () => {
		const p = await cookie();
		const [id] = await recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOON('2026-11-25'),
			eventId: null,
			lines: [{ productId: p.id, qty: 1 }],
			userId: null
		});
		await db
			.update(writeOffs)
			.set({ reason: 'Stale, old\nbatch' })
			.where(eq(writeOffs.id, id))
			.run();
		expect((await csvFor(db, 'waste', week)).body).toContain(',"Stale, old\nbatch",');
	});
});

describe('order payments csv', () => {
	it('takes tax_share from taxShares and marks a voided payment', async () => {
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		const bad = await pay(o.id, 'payment', 100, '2026-11-26');
		await voidPayment(db, bad.id, 'Typo', NOON('2026-11-30'));
		const rows = lines((await csvFor(db, 'order-payments', week)).body).slice(1);
		expect(rows).toEqual([
			`2026-11-25,${o.number},Jane Doe,deposit,50.00,Card,3.27,`,
			`2026-11-26,${o.number},Jane Doe,payment,1.00,Card,,yes`
		]);
	});
});

describe('orders, tax and waste csv', () => {
	it('lists a picked-up order with total, tax, cost and profit', async () => {
		const o = await order(10000);
		await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		const rows = lines((await csvFor(db, 'orders', week)).body).slice(1);
		expect(rows).toEqual([`2026-11-25,${o.number},Jane Doe,107.00,7.00,0.00,100.00`]);
	});

	it('gives tax per day per source', async () => {
		const p = await createProduct(db, {
			name: 'Taxed',
			priceCents: 1000,
			taxable: true,
			forSale: true
		});
		await recordSale(db, {
			id: 't1',
			occurredAt: NOON('2026-11-24'),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
			userId: null
		});
		const rows = lines((await csvFor(db, 'tax', week)).body).slice(1);
		expect(rows).toEqual(['2026-11-24,Other sales,0.70,10.00']);
	});

	it('lists a giveaway and keeps a voided one', async () => {
		const p = await cookie();
		await recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOON('2026-11-25'),
			eventId: null,
			lines: [{ productId: p.id, qty: 3 }],
			userId: null
		});
		const rows = lines((await csvFor(db, 'waste', week)).body).slice(1);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatch(/^2026-11-25,given_away,Cookie,3,/);
		expect(rows[0].endsWith(',')).toBe(true);
	});
});

describe('waste csv lot amounts', () => {
	it('writes a lot write-off amount with its unit', async () => {
		const dough = (
			await createItem(db, {
				name: 'Cookie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const lotId = await createLot(db, {
			itemId: dough,
			sessionId: null,
			madeBase: 1.5,
			basePerBatch: 1,
			unitLabel: 'batch',
			unitCostCents: 400,
			location: 'fridge',
			kit: false,
			occurredAt: NOON('2026-11-24'),
			userId: null
		});
		await writeOffLot(db, lotId, {
			kind: 'tossed',
			reason: 'Mouldy',
			occurredAt: NOON('2026-11-25'),
			userId: null
		});
		expect(lines((await csvFor(db, 'waste', week)).body).slice(1)).toEqual([
			'2026-11-25,tossed,Cookie dough,1 1/2 batches,6.00,,,Mouldy,'
		]);
	});
});

describe('purchases and expenses csv', () => {
	it('lists a stock purchase with quantity, unit and unit cost', async () => {
		const item = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		const pkg = await addPackage(db, item.id, { size: 1, unit: 'lb' });
		await spend({
			amountCents: 2000,
			lines: [{ kind: 'stock', itemId: item.id, packageId: pkg.id, count: 2, priceEachCents: 1000 }]
		});
		expect(lines((await csvFor(db, 'purchases', week)).body).slice(1)).toEqual([
			'2026-11-25,Flour,2,lb,20.00,10.00,Costco'
		]);
		expect(lines((await csvFor(db, 'expenses', week)).body).slice(1)).toEqual([
			'2026-11-25,Costco,Ingredients,,Flour,20.00,20.00,,'
		]);
	});

	it('tags an event expense', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-25', boothFeeCents: null });
		await spend({
			eventId: ev.id,
			amountCents: 500,
			lines: [
				{
					kind: 'other',
					description: 'Table',
					categoryId: await cat('Ingredients'),
					amountCents: 500
				}
			]
		});
		expect(lines((await csvFor(db, 'expenses', week)).body)[1]).toContain(',event: Fair,');
	});
});

describe('GET /reports/export/[kind]', () => {
	const call = async (kind: string, q = '?p=week&d=2026-11-25') =>
		(GET as unknown as (e: { url: URL; params: { kind: string } }) => Promise<Response>)({
			url: new URL(`http://localhost/reports/export/${kind}${q}`),
			params: { kind }
		});

	it('sends csv with attachment and no-store headers', async () => {
		const res = await call('sales');
		expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
		expect(res.headers.get('content-disposition')).toBe(
			'attachment; filename="sales-2026-11-23-to-2026-11-29.csv"'
		);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.text()).toBe(HEADERS.sales + '\r\n');
	});

	it('returns 404 for an unknown kind', async () => {
		await expect(async () => call('nope')).rejects.toMatchObject({ status: 404 });
	});
});
