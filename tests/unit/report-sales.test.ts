import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { recordPayment } from '../../src/lib/core/orders/payments';
import { createEvent } from '../../src/lib/core/events/events';
import { dayRows, salesSummary } from '../../src/lib/core/reports/sales';
import { openTestDb } from './helpers/db';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);

let db: CoreDb;
let cookie: string;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true })
	).id;
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

const sell = async (
	occurredAt: number,
	priceCents?: number,
	eventId: string | null = null,
	qty = 1
) => {
	const p = priceCents
		? (
				await createProduct(db, {
					name: `P${priceCents}${Math.random()}`,
					priceCents,
					taxable: true,
					forSale: true
				})
			).id
		: cookie;
	return await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt,
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p, qty, discount: null }],
		userId: null
	});
};

const order = async (cents: number, name = 'Jane Doe') =>
	await createOrder(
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

const pay = async (
	orderId: string,
	kind: 'deposit' | 'payment' | 'refund',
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

it('splits sales by channel', async () => {
	const ev = await createEvent(db, { name: 'Market', date: '2026-11-25' });
	await sell(NOON('2026-11-25'), 1000, ev.id);
	await sell(NOON('2026-11-25'), 400);
	const o = await order(2500);
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const s = await salesSummary(db, week);
	expect(s).toMatchObject({
		eventsCents: 1000,
		otherCents: 400,
		ordersCents: 2500,
		salesCents: 3900
	});
});

it('excludes tax and voided sales', async () => {
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	const live = await sell(NOON('2026-11-25'), 500);
	expect(live.taxCents).toBe(35);
	const gone = await sell(NOON('2026-11-25'), 500);
	await voidSale(db, gone.id, 'Mistake', NOON('2026-11-25'));
	expect((await salesSummary(db, week)).salesCents).toBe(500);
});

it('counts an order on its pickup day, not its payment day', async () => {
	const o = await order(2500);
	await pay(o.id, 'deposit', 1000, '2026-11-20');
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const s = await salesSummary(db, { from: '2026-11-15', to: '2026-11-30' });
	expect(s.byDay.get('2026-11-25')!.salesCents).toBe(o.totalCents - o.taxCents);
	expect(s.byDay.has('2026-11-20')).toBe(false);
});

it('a refund after pickup lowers sales on its date', async () => {
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	const o = await order(1000);
	expect(o.totalCents).toBe(1070);
	await pay(o.id, 'payment', 1070, '2026-11-25');
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	await pay(o.id, 'refund', 1070, '2026-11-26');
	const s = await salesSummary(db, week);
	expect(s.byDay.get('2026-11-26')!.salesCents).toBe(-1000);
	expect(s.salesCents).toBe(0);
});

it('skips a refund on an order that is not picked up', async () => {
	const o = await order(1000);
	await pay(o.id, 'payment', 1000, '2026-11-25');
	await pay(o.id, 'refund', 500, '2026-11-26');
	expect((await salesSummary(db, week)).salesCents).toBe(0);
});

it('cost and gross profit', async () => {
	await addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 150,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	await sell(NOON('2026-11-25'), undefined, null, 4);
	// Cookies sell at $3.00; no tax is set up, so each counts $3.00.
	const s = await salesSummary(db, week);
	expect(s).toMatchObject({
		salesCents: 1200,
		cogsCents: 600,
		grossProfitCents: 600,
		marginPct: 50
	});
});

it('costs missing', async () => {
	const sale = await sell(NOON('2026-11-25'));
	const s = await salesSummary(db, week);
	expect(s.costsMissing.saleIds).toEqual([sale.id]);
});

it('late-evening sale stays on its local day', async () => {
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'America/Chicago' });
	await sell(at('2026-11-28T23:30:00-06:00'));
	const s = await salesSummary(db, { from: '2026-11-28', to: '2026-11-28' });
	expect([...s.byDay.keys()]).toEqual(['2026-11-28']);
});

it('dayRows lists events, then orders, then other sales', async () => {
	const ev = await createEvent(db, { name: 'Market', date: '2026-11-25' });
	await sell(NOON('2026-11-25'), 1000, ev.id);
	await sell(NOON('2026-11-25'), 400);
	const o = await order(2500, 'Ana');
	await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	const rows = await dayRows(db, '2026-11-25');
	expect(rows.map((r) => [r.kind, r.label, r.salesCents])).toEqual([
		['event', 'Market', 1000],
		['order', `Order #${o.number} · Ana`, 2500],
		['other', 'Other sales', 400]
	]);
});
