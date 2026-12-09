import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { recordPayment } from '../../src/lib/core/orders/payments';
import { createEvent } from '../../src/lib/core/events/events';
import { salesSummary } from '../../src/lib/core/reports/sales';
import { channelSummary } from '../../src/lib/core/reports/channels';
import { openTestDb } from './helpers/db';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);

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

const sell = async (occurredAt: number, priceCents: number, eventId: string | null = null) => {
	const p = (
		await createProduct(db, {
			name: `P${priceCents}${Math.random()}`,
			priceCents,
			taxable: true,
			forSale: true
		})
	).id;
	return await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt,
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p, qty: 1, discount: null }],
		userId: null
	});
};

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
	kind: 'payment' | 'refund',
	amountCents: number,
	paidOn: string
) =>
	await recordPayment(db, {
		orderId,
		kind,
		amountCents,
		paymentTypeId: card,
		paidOn,
		userId: null,
		now: NOON('2026-11-30')
	});

const week = { from: '2026-11-23', to: '2026-11-29' };

it('channelSummary matches salesSummary', async () => {
	const ev = await createEvent(db, { name: 'Market', date: '2026-11-24' });
	await sell(NOON('2026-11-24'), 1000, ev.id);
	await sell(NOON('2026-11-25'), 400);
	const gone = await sell(NOON('2026-11-25'), 999);
	await voidSale(db, gone.id, 'Mistake', NOON('2026-11-25'));
	const o = await order(2500);
	await pay(o.id, 'payment', o.totalCents, '2026-11-25');
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	await pay(o.id, 'refund', 535, '2026-11-27');

	const s = await salesSummary(db, week);
	const c = await channelSummary(db, week);
	expect(c.total.salesCents).toBe(s.salesCents);
	expect(c.total.cogsCents).toBe(s.cogsCents);
	expect(c.total.grossProfitCents).toBe(s.grossProfitCents);
	expect(c.booth.salesCents).toBe(s.eventsCents + s.otherCents);
	expect(c.orders.salesCents).toBe(s.ordersCents);
	expect(c.orders.salesCents).toBe(2000);
	expect(c.booth.count).toBe(2);
	expect(c.orders.count).toBe(1);
	expect(c.total.count).toBe(3);
	expect(c.costsMissing).toBe(true);
});

it('byDay splits booth and orders', async () => {
	await sell(NOON('2026-11-25'), 400);
	const o = await order(2500);
	await pay(o.id, 'payment', o.totalCents, '2026-11-25');
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	await pay(o.id, 'refund', 535, '2026-11-27');
	const c = await channelSummary(db, week);
	expect(c.byDay.get('2026-11-25')).toEqual({ boothCents: 400, ordersCents: 2500 });
	expect(c.byDay.get('2026-11-27')).toEqual({ boothCents: 0, ordersCents: -500 });
});
