import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { recordSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { cancelOrder, recordPayment } from '../../src/lib/server/orders/payments';
import { createEvent, recordBoothFee } from '../../src/lib/server/events/events';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense, type ExpenseInput } from '../../src/lib/server/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/server/inventory/items';
import { cashFlow, categoryDetail } from '../../src/lib/server/reports/cash';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);
const week = { from: '2026-11-23', to: '2026-11-29' };

let db: AppDb;
let dir: string;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'cash-'));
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

const cat = (name: string) =>
	listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!.id;

const order = (cents: number) =>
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
					taxable: true,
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

const sellFive = () => {
	const p = createProduct(db, { name: 'Cookie', priceCents: 500, taxable: false, forSale: true });
	recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON('2026-11-24'),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
		userId: null
	});
	return p;
};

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

const stocked = (name: string) => {
	const item = createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'lb' });
	return { id: item.id, pkg: addPackage(db, item.id, { size: 1, unit: 'lb' }).id };
};
const stockLine = (i: { id: string; pkg: string }, count: number, priceEachCents: number) => ({
	kind: 'stock' as const,
	itemId: i.id,
	packageId: i.pkg,
	count,
	priceEachCents
});

describe('cashFlow', () => {
	it('income adds sales and order payments less tax', () => {
		sellFive();
		const o = order(10000);
		expect(o.taxCents).toBe(700);
		pay(o.id, 'deposit', 5000, '2026-11-25');
		const c = cashFlow(db, week);
		expect(c.salesIncomeCents).toBe(500);
		expect(c.orderIncomeCents).toBe(5000 - 327);
		expect(c.taxCents).toBe(327);
		expect(c.incomeCents).toBe(500 + 4673);
	});

	it('a kept deposit on a cancelled order is income', () => {
		const o = order(10000);
		pay(o.id, 'deposit', 5000, '2026-11-25');
		cancelOrder(db, o.id, null, null, NOON('2026-11-26'));
		expect(cashFlow(db, week).orderIncomeCents).toBe(4673);
	});

	it('a refund lowers income by amount less its tax share', () => {
		const o = order(10000);
		pay(o.id, 'deposit', 5000, '2026-11-25');
		pay(o.id, 'refund', 2000, '2026-11-26');
		// Refund share is 196 - 327 = -131, so it lowers income by 2000 - 131.
		expect(cashFlow(db, week).orderIncomeCents).toBe(4673 - 1869);
	});

	it('expenses use the business share and net is income less expenses', () => {
		sellFive();
		spend({
			amountCents: 2000,
			lines: [
				{ kind: 'other', description: 'Boxes', categoryId: cat('Ingredients'), amountCents: 600 }
			]
		});
		const c = cashFlow(db, week);
		expect(c.expensesCents).toBe(600);
		expect(c.byCategory).toEqual([
			{ categoryId: cat('Ingredients'), name: 'Ingredients', cents: 600 }
		]);
		expect(c.netCents).toBe(c.incomeCents - 600);
	});
});

describe('categoryDetail', () => {
	it('groups stock lines by item, with quantity text', () => {
		const flour = stocked('Flour');
		const butter = stocked('Butter');
		spend({ amountCents: 1000, lines: [stockLine(flour, 1, 1000)] });
		spend({ amountCents: 1200, lines: [stockLine(flour, 1, 1200)] });
		spend({ amountCents: 800, lines: [stockLine(butter, 1, 800)] });
		const d = categoryDetail(db, week, cat('Ingredients'))!;
		expect(d.totalCents).toBe(3000);
		expect(d.items).toEqual([
			{
				itemId: flour.id,
				kind: 'item',
				name: 'Flour',
				cents: 2200,
				qtyText: '2 lb',
				purchases: 2
			},
			{ itemId: butter.id, kind: 'item', name: 'Butter', cents: 800, qtyText: '1 lb', purchases: 1 }
		]);
		expect(d.payees).toEqual([]);
	});

	it('groups resale lines by product as product rows', () => {
		const p = createProduct(db, { name: 'Jam jar', priceCents: 900, taxable: true, forSale: true });
		spend({
			categoryId: null,
			amountCents: 1800,
			lines: [{ kind: 'resale', productId: p.id, count: 6, priceEachCents: 300 }]
		});
		const resaleCat = categoryDetail(db, week, cashFlow(db, week).byCategory[0].categoryId)!;
		expect(resaleCat.items).toMatchObject([
			{ itemId: p.id, kind: 'product', name: 'Jam jar', cents: 1800, purchases: 1 }
		]);
	});

	it('lists other lines by payee', () => {
		const ev = createEvent(db, { name: 'Holiday Market', date: '2026-11-25', boothFeeCents: 4000 });
		const { expenseId } = recordBoothFee(db, ev.id, null, NOON('2026-11-24'));
		const booth = cashFlow(db, week).byCategory[0].categoryId;
		const d = categoryDetail(db, week, booth)!;
		expect(d.items).toEqual([]);
		expect(d.payees).toHaveLength(1);
		expect(d.payees[0]).toMatchObject({ payee: 'Holiday Market', cents: 4000 });
		expect(d.payees[0].lines[0]).toMatchObject({ expenseId, spentOn: '2026-11-25', cents: 4000 });
	});

	it('is null for an unknown category', () => {
		expect(categoryDetail(db, week, 'nope')).toBeNull();
	});
});
