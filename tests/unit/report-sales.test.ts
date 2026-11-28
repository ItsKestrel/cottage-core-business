import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { recordSale, voidSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { recordPayment } from '../../src/lib/server/orders/payments';
import { createEvent } from '../../src/lib/server/events/events';
import { dayRows, salesSummary } from '../../src/lib/server/reports/sales';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);

let db: AppDb;
let cookie: string;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true }).id;
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});

const sell = (occurredAt: number, priceCents?: number, eventId: string | null = null, qty = 1) => {
	const p = priceCents
		? createProduct(db, {
				name: `P${priceCents}${Math.random()}`,
				priceCents,
				taxable: true,
				forSale: true
			}).id
		: cookie;
	return recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt,
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p, qty, discount: null }],
		userId: null
	});
};

const order = (cents: number, name = 'Jane Doe') =>
	createOrder(
		db,
		{
			customer: { name },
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

const pay = (
	orderId: string,
	kind: 'deposit' | 'payment' | 'refund',
	amountCents: number,
	paidOn: string
) =>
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

it('splits sales by channel', () => {
	const ev = createEvent(db, { name: 'Market', date: '2026-11-25' });
	sell(NOON('2026-11-25'), 1000, ev.id);
	sell(NOON('2026-11-25'), 400);
	const o = order(2500);
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const s = salesSummary(db, week);
	expect(s).toMatchObject({
		eventsCents: 1000,
		otherCents: 400,
		ordersCents: 2500,
		salesCents: 3900
	});
});

it('excludes tax and voided sales', () => {
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	const live = sell(NOON('2026-11-25'), 500);
	expect(live.taxCents).toBe(35);
	const gone = sell(NOON('2026-11-25'), 500);
	voidSale(db, gone.id, 'Mistake', NOON('2026-11-25'));
	expect(salesSummary(db, week).salesCents).toBe(500);
});

it('counts an order on its pickup day, not its payment day', () => {
	const o = order(2500);
	pay(o.id, 'deposit', 1000, '2026-11-20');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const s = salesSummary(db, { from: '2026-11-15', to: '2026-11-30' });
	expect(s.byDay.get('2026-11-25')!.salesCents).toBe(o.totalCents - o.taxCents);
	expect(s.byDay.has('2026-11-20')).toBe(false);
});

it('a refund after pickup lowers sales on its date', () => {
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	const o = order(1000);
	expect(o.totalCents).toBe(1070);
	pay(o.id, 'payment', 1070, '2026-11-25');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	pay(o.id, 'refund', 1070, '2026-11-26');
	const s = salesSummary(db, week);
	expect(s.byDay.get('2026-11-26')!.salesCents).toBe(-1000);
	expect(s.salesCents).toBe(0);
});

it('skips a refund on an order that is not picked up', () => {
	const o = order(1000);
	pay(o.id, 'payment', 1000, '2026-11-25');
	pay(o.id, 'refund', 500, '2026-11-26');
	expect(salesSummary(db, week).salesCents).toBe(0);
});

it('cost and gross profit', () => {
	addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 150,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	sell(NOON('2026-11-25'), undefined, null, 4);
	// Cookies sell at $3.00; no tax is set up, so each counts $3.00.
	const s = salesSummary(db, week);
	expect(s).toMatchObject({
		salesCents: 1200,
		cogsCents: 600,
		grossProfitCents: 600,
		marginPct: 50
	});
});

it('costs missing', () => {
	const sale = sell(NOON('2026-11-25'));
	const s = salesSummary(db, week);
	expect(s.costsMissing.saleIds).toEqual([sale.id]);
});

it('late-evening sale stays on its local day', () => {
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'America/Chicago' });
	sell(at('2026-11-28T23:30:00-06:00'));
	const s = salesSummary(db, { from: '2026-11-28', to: '2026-11-28' });
	expect([...s.byDay.keys()]).toEqual(['2026-11-28']);
});

it('dayRows lists events, then orders, then other sales', () => {
	const ev = createEvent(db, { name: 'Market', date: '2026-11-25' });
	sell(NOON('2026-11-25'), 1000, ev.id);
	sell(NOON('2026-11-25'), 400);
	const o = order(2500, 'Ana');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const rows = dayRows(db, '2026-11-25');
	expect(rows.map((r) => [r.kind, r.label, r.salesCents])).toEqual([
		['event', 'Market', 1000],
		['order', `Order #${o.number} · Ana`, 2500],
		['other', 'Other sales', 400]
	]);
});
