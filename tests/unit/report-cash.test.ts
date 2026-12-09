import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { cancelOrder, recordPayment } from '../../src/lib/core/orders/payments';
import { createEvent, recordBoothFee } from '../../src/lib/core/events/events';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense, type ExpenseInput } from '../../src/lib/core/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { cashFlow, categoryDetail } from '../../src/lib/core/reports/cash';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);
const week = { from: '2026-11-23', to: '2026-11-29' };

let db: CoreDb;
let dir: string;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	dir = mkdtempSync(join(tmpdir(), 'cash-'));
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

const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

const order = async (cents: number) =>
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
					taxable: true,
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

const sellFive = async () => {
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 500,
		taxable: false,
		forSale: true
	});
	await recordSale(db, {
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

const stocked = async (name: string) => {
	const item = await createItem(db, {
		name,
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	return { id: item.id, pkg: (await addPackage(db, item.id, { size: 1, unit: 'lb' })).id };
};
const stockLine = (i: { id: string; pkg: string }, count: number, priceEachCents: number) => ({
	kind: 'stock' as const,
	itemId: i.id,
	packageId: i.pkg,
	count,
	priceEachCents
});

describe('cashFlow', () => {
	it('income adds sales and order payments less tax', async () => {
		await sellFive();
		const o = await order(10000);
		expect(o.taxCents).toBe(700);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		const c = await cashFlow(db, week);
		expect(c.salesIncomeCents).toBe(500);
		expect(c.orderIncomeCents).toBe(5000 - 327);
		expect(c.taxCents).toBe(327);
		expect(c.incomeCents).toBe(500 + 4673);
	});

	it('a kept deposit on a cancelled order is income', async () => {
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		await cancelOrder(db, o.id, null, null, NOON('2026-11-26'));
		expect((await cashFlow(db, week)).orderIncomeCents).toBe(4673);
	});

	it('a refund lowers income by amount less its tax share', async () => {
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		await pay(o.id, 'refund', 2000, '2026-11-26');
		// Refund share is 196 - 327 = -131, so it lowers income by 2000 - 131.
		expect((await cashFlow(db, week)).orderIncomeCents).toBe(4673 - 1869);
	});

	it('expenses use the business share and net is income less expenses', async () => {
		await sellFive();
		await spend({
			amountCents: 2000,
			lines: [
				{
					kind: 'other',
					description: 'Boxes',
					categoryId: await cat('Ingredients'),
					amountCents: 600
				}
			]
		});
		const c = await cashFlow(db, week);
		expect(c.expensesCents).toBe(600);
		expect(c.byCategory).toEqual([
			{ categoryId: await cat('Ingredients'), name: 'Ingredients', cents: 600 }
		]);
		expect(c.netCents).toBe(c.incomeCents - 600);
	});
});

describe('categoryDetail', () => {
	it('groups stock lines by item, with quantity text', async () => {
		const flour = await stocked('Flour');
		const butter = await stocked('Butter');
		await spend({ amountCents: 1000, lines: [stockLine(flour, 1, 1000)] });
		await spend({ amountCents: 1200, lines: [stockLine(flour, 1, 1200)] });
		await spend({ amountCents: 800, lines: [stockLine(butter, 1, 800)] });
		const d = (await categoryDetail(db, week, await cat('Ingredients')))!;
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

	it('groups resale lines by product as product rows', async () => {
		const p = await createProduct(db, {
			name: 'Jam jar',
			priceCents: 900,
			taxable: true,
			forSale: true
		});
		await spend({
			categoryId: null,
			amountCents: 1800,
			lines: [{ kind: 'resale', productId: p.id, count: 6, priceEachCents: 300 }]
		});
		const resaleCat = (await categoryDetail(
			db,
			week,
			(await cashFlow(db, week)).byCategory[0].categoryId
		))!;
		expect(resaleCat.items).toMatchObject([
			{ itemId: p.id, kind: 'product', name: 'Jam jar', cents: 1800, purchases: 1 }
		]);
	});

	it('lists other lines by payee', async () => {
		const ev = await createEvent(db, {
			name: 'Holiday Market',
			date: '2026-11-25',
			boothFeeCents: 4000
		});
		const { expenseId } = await recordBoothFee(db, memoryFiles(), ev.id, null, NOON('2026-11-24'));
		const booth = (await cashFlow(db, week)).byCategory[0].categoryId;
		const d = (await categoryDetail(db, week, booth))!;
		expect(d.items).toEqual([]);
		expect(d.payees).toHaveLength(1);
		expect(d.payees[0]).toMatchObject({ payee: 'Holiday Market', cents: 4000 });
		expect(d.payees[0].lines[0]).toMatchObject({ expenseId, spentOn: '2026-11-25', cents: 4000 });
	});

	it('is null for an unknown category', async () => {
		expect(await categoryDetail(db, week, 'nope')).toBeNull();
	});
});
