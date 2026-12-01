import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { recordSale, voidSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { recordPayment } from '../../src/lib/server/orders/payments';
import { createEvent } from '../../src/lib/server/events/events';
import { salesSummary } from '../../src/lib/server/reports/sales';
import { channelSummary } from '../../src/lib/server/reports/channels';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);

let db: AppDb;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});

const sell = (occurredAt: number, priceCents: number, eventId: string | null = null) => {
	const p = createProduct(db, {
		name: `P${priceCents}${Math.random()}`,
		priceCents,
		taxable: true,
		forSale: true
	}).id;
	return recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt,
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p, qty: 1, discount: null }],
		userId: null
	});
};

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

const pay = (orderId: string, kind: 'payment' | 'refund', amountCents: number, paidOn: string) =>
	recordPayment(db, {
		orderId,
		kind,
		amountCents,
		paymentTypeId: card,
		paidOn,
		userId: null,
		now: NOON('2026-11-30')
	});

const week = { from: '2026-11-23', to: '2026-11-29' };

it('channelSummary matches salesSummary', () => {
	const ev = createEvent(db, { name: 'Market', date: '2026-11-24' });
	sell(NOON('2026-11-24'), 1000, ev.id);
	sell(NOON('2026-11-25'), 400);
	const gone = sell(NOON('2026-11-25'), 999);
	voidSale(db, gone.id, 'Mistake', NOON('2026-11-25'));
	const o = order(2500);
	pay(o.id, 'payment', o.totalCents, '2026-11-25');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	pay(o.id, 'refund', 535, '2026-11-27');

	const s = salesSummary(db, week);
	const c = channelSummary(db, week);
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

it('byDay splits booth and orders', () => {
	sell(NOON('2026-11-25'), 400);
	const o = order(2500);
	pay(o.id, 'payment', o.totalCents, '2026-11-25');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	pay(o.id, 'refund', 535, '2026-11-27');
	const c = channelSummary(db, week);
	expect(c.byDay.get('2026-11-25')).toEqual({ boothCents: 400, ordersCents: 2500 });
	expect(c.byDay.get('2026-11-27')).toEqual({ boothCents: 0, ordersCents: -500 });
});
