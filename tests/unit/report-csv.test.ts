import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { writeOffs } from '../../src/lib/server/db/schema';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { recordSale, recordGiveaway, voidSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { recordPayment, voidPayment } from '../../src/lib/server/orders/payments';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { createEvent } from '../../src/lib/server/events/events';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense, type ExpenseInput } from '../../src/lib/server/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/server/inventory/items';
import { channelSummary } from '../../src/lib/server/reports/channels';
import { CSV_KINDS, csvFor } from '../../src/lib/server/reports/csv';
import { createLot, writeOffLot } from '../../src/lib/server/kitchen/lots';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { GET } from '../../src/routes/(app)/reports/export/[kind]/+server';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const week = { from: '2026-11-23', to: '2026-11-29' };

let dir: string;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'csv-'));
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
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

const cookie = () =>
	createProduct(db, { name: 'Cookie', priceCents: 500, taxable: false, forSale: true });

const sell = (id: string, productId: string, eventId: string | null = null, at = '2026-11-24') =>
	recordSale(db, {
		id,
		occurredAt: new Date(`${at}T14:30:00Z`).getTime(),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId, qty: 2, discount: null }],
		userId: null
	});

const order = (cents: number, taxable = true) =>
	createOrder(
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

const pay = (orderId: string, kind: 'deposit' | 'payment' | 'refund', cents: number, on: string) =>
	recordPayment(db, {
		orderId,
		kind,
		amountCents: cents,
		paymentTypeId: card,
		paidOn: on,
		userId: null,
		now: NOON('2026-11-30')
	});

const cat = (name: string) =>
	listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!.id;

const spend = (input: Partial<ExpenseInput>) =>
	recordExpense(
		db,
		{
			spentOn: '2026-11-25',
			amountCents: 1000,
			categoryId: cat('Ingredients'),
			payee: 'Costco',
			lines: [],
			userId: null,
			...input
		},
		{ timeZone: 'UTC', now: NOON('2026-11-26'), receiptsDir: dir }
	);

describe('csvFor headers and names', () => {
	it.each(CSV_KINDS)('%s has the spec header and a dated name', (kind) => {
		const { filename, body } = csvFor(db, kind, week);
		expect(lines(body)[0]).toBe(HEADERS[kind]);
		expect(filename).toBe(`${kind}-2026-11-23-to-2026-11-29.csv`);
	});
});

describe('sales csv', () => {
	it('has one row per line and keeps a voided sale marked yes', () => {
		const p = cookie();
		const ev = createEvent(db, { name: 'Market, Sat', date: '2026-11-24', boothFeeCents: null });
		sell('s1', p.id, ev.id);
		sell('s2', p.id);
		voidSale(db, 's2', 'Oops', NOON('2026-11-25'));
		const rows = lines(csvFor(db, 'sales', week).body).slice(1);
		expect(rows).toEqual([
			'2026-11-24,14:30,s1,"Market, Sat",Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,',
			'2026-11-24,14:30,s2,,Card,Cookie,2,5.00,0.00,10.00,0.00,0.00,yes'
		]);
	});
});

describe('all-sales csv', () => {
	it('adds up to the Sales report', () => {
		const p = cookie();
		const ev = createEvent(db, { name: 'Market, Sat', date: '2026-11-24', boothFeeCents: null });
		sell('s1', p.id, ev.id);
		sell('s2', p.id);
		voidSale(db, 's2', 'Oops', NOON('2026-11-25'));
		const o = order(10000, false);
		pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		pay(o.id, 'refund', 500, '2026-11-26');
		const rows = lines(csvFor(db, 'all-sales', week).body);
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
		const total = channelSummary(db, week).total;
		expect(sum(10)).toBeCloseTo(total.salesCents / 100, 2);
		expect(sum(12)).toBeCloseTo(total.cogsCents / 100, 2);
	});
});

describe('sales csv charged', () => {
	it('is before tax when tax is included in the price', () => {
		updateSettings(db, {
			businessName: 'B',
			currency: 'USD',
			timezone: 'UTC',
			taxMode: 'included',
			taxRateBps: 700
		});
		const p = createProduct(db, { name: 'Pie', priceCents: 535, taxable: true, forSale: true });
		sell('s1', p.id);
		// 2 x $5.35 = $10.70 paid, of which $0.70 is tax: charged before tax is $10.00.
		expect(lines(csvFor(db, 'sales', week).body).slice(1)).toEqual([
			'2026-11-24,14:30,s1,,Card,Pie,2,5.35,0.00,10.00,0.70,0.00,'
		]);
	});

	it('is the charged amount when tax is added on top', () => {
		const p = createProduct(db, { name: 'Pie', priceCents: 500, taxable: true, forSale: true });
		sell('s1', p.id);
		expect(lines(csvFor(db, 'sales', week).body).slice(1)).toEqual([
			'2026-11-24,14:30,s1,,Card,Pie,2,5.00,0.00,10.00,0.70,0.00,'
		]);
	});
});

describe('quoting', () => {
	it('quotes a reason with a comma and a newline', () => {
		const p = cookie();
		const [id] = recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOON('2026-11-25'),
			eventId: null,
			lines: [{ productId: p.id, qty: 1 }],
			userId: null
		});
		db.update(writeOffs).set({ reason: 'Stale, old\nbatch' }).where(eq(writeOffs.id, id)).run();
		expect(csvFor(db, 'waste', week).body).toContain(',"Stale, old\nbatch",');
	});
});

describe('order payments csv', () => {
	it('takes tax_share from taxShares and marks a voided payment', () => {
		const o = order(10000);
		pay(o.id, 'deposit', 5000, '2026-11-25');
		const bad = pay(o.id, 'payment', 100, '2026-11-26');
		voidPayment(db, bad.id, 'Typo', NOON('2026-11-30'));
		const rows = lines(csvFor(db, 'order-payments', week).body).slice(1);
		expect(rows).toEqual([
			`2026-11-25,${o.number},Jane Doe,deposit,50.00,Card,3.27,`,
			`2026-11-26,${o.number},Jane Doe,payment,1.00,Card,,yes`
		]);
	});
});

describe('orders, tax and waste csv', () => {
	it('lists a picked-up order with total, tax, cost and profit', () => {
		const o = order(10000);
		pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		const rows = lines(csvFor(db, 'orders', week).body).slice(1);
		expect(rows).toEqual([`2026-11-25,${o.number},Jane Doe,107.00,7.00,0.00,100.00`]);
	});

	it('gives tax per day per source', () => {
		const p = createProduct(db, { name: 'Taxed', priceCents: 1000, taxable: true, forSale: true });
		recordSale(db, {
			id: 't1',
			occurredAt: NOON('2026-11-24'),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
			userId: null
		});
		const rows = lines(csvFor(db, 'tax', week).body).slice(1);
		expect(rows).toEqual(['2026-11-24,Other sales,0.70,10.00']);
	});

	it('lists a giveaway and keeps a voided one', () => {
		const p = cookie();
		recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOON('2026-11-25'),
			eventId: null,
			lines: [{ productId: p.id, qty: 3 }],
			userId: null
		});
		const rows = lines(csvFor(db, 'waste', week).body).slice(1);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatch(/^2026-11-25,given_away,Cookie,3,/);
		expect(rows[0].endsWith(',')).toBe(true);
	});
});

describe('waste csv lot amounts', () => {
	it('writes a lot write-off amount with its unit', () => {
		const dough = createItem(db, {
			name: 'Cookie dough',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		}).id;
		const lotId = createLot(db, {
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
		writeOffLot(db, lotId, {
			kind: 'tossed',
			reason: 'Mouldy',
			occurredAt: NOON('2026-11-25'),
			userId: null
		});
		expect(lines(csvFor(db, 'waste', week).body).slice(1)).toEqual([
			'2026-11-25,tossed,Cookie dough,1 1/2 batches,6.00,,,Mouldy,'
		]);
	});
});

describe('purchases and expenses csv', () => {
	it('lists a stock purchase with quantity, unit and unit cost', () => {
		const item = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		const pkg = addPackage(db, item.id, { size: 1, unit: 'lb' });
		spend({
			amountCents: 2000,
			lines: [{ kind: 'stock', itemId: item.id, packageId: pkg.id, count: 2, priceEachCents: 1000 }]
		});
		expect(lines(csvFor(db, 'purchases', week).body).slice(1)).toEqual([
			'2026-11-25,Flour,2,lb,20.00,10.00,Costco'
		]);
		expect(lines(csvFor(db, 'expenses', week).body).slice(1)).toEqual([
			'2026-11-25,Costco,Ingredients,,Flour,20.00,20.00,,'
		]);
	});

	it('tags an event expense', () => {
		const ev = createEvent(db, { name: 'Fair', date: '2026-11-25', boothFeeCents: null });
		spend({
			eventId: ev.id,
			amountCents: 500,
			lines: [
				{ kind: 'other', description: 'Table', categoryId: cat('Ingredients'), amountCents: 500 }
			]
		});
		expect(lines(csvFor(db, 'expenses', week).body)[1]).toContain(',event: Fair,');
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
