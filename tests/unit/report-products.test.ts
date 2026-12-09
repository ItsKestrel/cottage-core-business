import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { productSales } from '../../src/lib/core/reports/products';
import { openTestDb } from './helpers/db';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const week = { from: '2026-11-23', to: '2026-11-29' };

let db: CoreDb;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

const product = async (name: string, priceCents: number) =>
	(await createProduct(db, { name, priceCents, taxable: true, forSale: true })).id;

const stock = async (productId: string, qty: number, unitCostCents: number) =>
	await addStockByHand(db, {
		productId,
		qty,
		unitCostCents,
		frozen: false,
		occurredAt: 1,
		userId: null
	});

const sell = async (productId: string, qty: number, extraOther = false) =>
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON('2026-11-25'),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [
			{ kind: 'product', productId, qty, discount: null },
			...(extraOther
				? [
						{
							kind: 'other' as const,
							description: 'Tip jar',
							amountCents: 700,
							taxable: false,
							discount: null
						}
					]
				: [])
		],
		userId: null
	});

const orderOf = async (productId: string, qty: number, withCustom = false) => {
	const o = await createOrder(
		db,
		{
			customer: { name: 'Jane' },
			dueDate: '2026-11-25',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{ kind: 'product', productId, qty, discount: null },
				...(withCustom
					? [
							{
								kind: 'custom' as const,
								description: 'Cake',
								qty: 1,
								priceCents: 5000,
								recipeId: null,
								taxable: true,
								discount: null
							}
						]
					: [])
			],
			status: 'confirmed'
		},
		null,
		NOON('2026-11-18')
	);
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	return o;
};

it('merges selling-mode and order lines of the same product', async () => {
	const cookie = await product('Cookie', 300);
	await stock(cookie, 20, 100);
	await sell(cookie, 2);
	await orderOf(cookie, 3);
	const rows = await productSales(db, week);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({
		productId: cookie,
		name: 'Cookie',
		sold: 5,
		salesCents: 1500,
		cogsCents: 500,
		grossProfitCents: 1000,
		costsMissing: false
	});
	expect(rows[0].marginPct).toBe(67);
});

it('sorts by gross profit by default and by units on request', async () => {
	const cookie = await product('Cookie', 300);
	const cake = await product('Cake', 2000);
	await stock(cookie, 20, 100);
	await stock(cake, 20, 500);
	await sell(cookie, 5);
	await sell(cake, 1);
	expect((await productSales(db, week)).map((r) => r.name)).toEqual(['Cake', 'Cookie']);
	expect((await productSales(db, week, 'units')).map((r) => r.name)).toEqual(['Cookie', 'Cake']);
	expect((await productSales(db, week, 'sales')).map((r) => r.name)).toEqual(['Cake', 'Cookie']);
});

it('leaves out Other sale lines and custom order lines', async () => {
	const cookie = await product('Cookie', 300);
	await sell(cookie, 1, true);
	await orderOf(cookie, 1, true);
	const rows = await productSales(db, week);
	expect(rows).toHaveLength(1);
	expect(rows[0].sold).toBe(2);
	expect(rows[0].salesCents).toBe(600);
});

it('flags missing costs', async () => {
	const cookie = await product('Cookie', 300);
	await sell(cookie, 1);
	expect((await productSales(db, week))[0].costsMissing).toBe(true);
});

it('removes included tax from a line: $5.00 at 7% is 467', async () => {
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'included',
		taxRateBps: 700
	});
	const p = await product('Pie', 500);
	await sell(p, 1);
	expect((await productSales(db, week))[0].salesCents).toBe(467);
});
