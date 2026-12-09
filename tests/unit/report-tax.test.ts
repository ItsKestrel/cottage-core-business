import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { cancelOrder, recordPayment } from '../../src/lib/core/orders/payments';
import { createEvent } from '../../src/lib/core/events/events';
import { cashFlow } from '../../src/lib/core/reports/cash';
import { taxSummary } from '../../src/lib/core/reports/tax';
import { openTestDb } from './helpers/db';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const week = { from: '2026-11-23', to: '2026-11-29' };

let db: CoreDb;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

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

const pay = async (orderId: string, kind: 'deposit' | 'refund', cents: number, on: string) =>
	await recordPayment(db, {
		orderId,
		kind,
		amountCents: cents,
		paymentTypeId: card,
		paidOn: on,
		userId: null,
		now: NOON('2026-11-30')
	});

async function eventSale() {
	const ev = await createEvent(db, { name: 'Market', date: '2026-11-24', boothFeeCents: null });
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 500,
		taxable: true,
		forSale: true
	});
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON('2026-11-24'),
		eventId: ev.id,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
		userId: null
	});
	return ev;
}

describe('taxSummary', () => {
	it('adds event sale tax and an order deposit share', async () => {
		const ev = await eventSale();
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		const t = await taxSummary(db, week);
		expect(t.taxOn).toBe(true);
		expect(t.taxCents).toBe(35 + 327);
		expect(t.salesBeforeTaxCents).toBe(500 + 4673);
		expect(t.bySource).toEqual([
			{ label: 'Market', eventId: ev.id, taxCents: 35, salesBeforeTaxCents: 500 },
			{ label: 'Orders', eventId: null, taxCents: 327, salesBeforeTaxCents: 4673 }
		]);
		expect(t.taxCents).toBe((await cashFlow(db, week)).taxCents);
	});

	it('counts the share of a kept deposit on a cancelled order', async () => {
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		await cancelOrder(db, o.id, null, null, NOON('2026-11-26'));
		expect((await taxSummary(db, week)).taxCents).toBe(327);
	});

	it('takes a refund share off', async () => {
		const o = await order(10000);
		await pay(o.id, 'deposit', 5000, '2026-11-25');
		await pay(o.id, 'refund', 2000, '2026-11-26');
		expect((await taxSummary(db, week)).taxCents).toBe(196); // 327 on the deposit, -131 on the refund
	});

	it('reports off with nothing collected', async () => {
		await updateSettings(db, { taxMode: 'off', taxRateBps: 0 });
		expect(await taxSummary(db, week)).toEqual({
			taxOn: false,
			taxCents: 0,
			salesBeforeTaxCents: 0,
			bySource: []
		});
	});
});
