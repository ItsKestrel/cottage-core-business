import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { recordSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { productSales } from '../../src/lib/server/reports/products';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const week = { from: '2026-11-23', to: '2026-11-29' };

let db: AppDb;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});

const product = (name: string, priceCents: number) =>
	createProduct(db, { name, priceCents, taxable: true, forSale: true }).id;

const stock = (productId: string, qty: number, unitCostCents: number) =>
	addStockByHand(db, { productId, qty, unitCostCents, frozen: false, occurredAt: 1, userId: null });

const sell = (productId: string, qty: number, extraOther = false) =>
	recordSale(db, {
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

const orderOf = (productId: string, qty: number, withCustom = false) => {
	const o = createOrder(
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
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	return o;
};

it('merges selling-mode and order lines of the same product', () => {
	const cookie = product('Cookie', 300);
	stock(cookie, 20, 100);
	sell(cookie, 2);
	orderOf(cookie, 3);
	const rows = productSales(db, week);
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

it('sorts by gross profit by default and by units on request', () => {
	const cookie = product('Cookie', 300);
	const cake = product('Cake', 2000);
	stock(cookie, 20, 100);
	stock(cake, 20, 500);
	sell(cookie, 5);
	sell(cake, 1);
	expect(productSales(db, week).map((r) => r.name)).toEqual(['Cake', 'Cookie']);
	expect(productSales(db, week, 'units').map((r) => r.name)).toEqual(['Cookie', 'Cake']);
	expect(productSales(db, week, 'sales').map((r) => r.name)).toEqual(['Cake', 'Cookie']);
});

it('leaves out Other sale lines and custom order lines', () => {
	const cookie = product('Cookie', 300);
	sell(cookie, 1, true);
	orderOf(cookie, 1, true);
	const rows = productSales(db, week);
	expect(rows).toHaveLength(1);
	expect(rows[0].sold).toBe(2);
	expect(rows[0].salesCents).toBe(600);
});

it('flags missing costs', () => {
	const cookie = product('Cookie', 300);
	sell(cookie, 1);
	expect(productSales(db, week)[0].costsMissing).toBe(true);
});

it('removes included tax from a line: $5.00 at 7% is 467', () => {
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'included',
		taxRateBps: 700
	});
	const p = product('Pie', 500);
	sell(p, 1);
	expect(productSales(db, week)[0].salesCents).toBe(467);
});
