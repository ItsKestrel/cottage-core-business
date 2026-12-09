import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { orders } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import {
	createOrder,
	getOrder,
	setStatusByHand,
	updateOrder,
	type OrderInput
} from '../../src/lib/core/orders/orders';
import { cancelOrder, recordPayment, voidPayment } from '../../src/lib/core/orders/payments';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let cookie: string;
let cash: string;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, {
		businessName: 'Bakes',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	cookie = (
		await createProduct(db, { name: 'Cake', priceCents: 4500, taxable: false, forSale: true })
	).id;
	cash = (await listPaymentTypes(db)).find((p) => p.label === 'Cash')!.id;
});

const input = (priceCents?: number): OrderInput => ({
	customer: { name: 'Jane Doe' },
	dueDate: '2026-12-01',
	fulfilment: 'pickup',
	discount: null,
	taxRateOverrideBps: null,
	lines: [{ kind: 'product', productId: cookie, qty: 1, priceCents, discount: null }]
});
const pay = async (orderId: string, kind: 'deposit' | 'payment' | 'refund', amountCents: number) =>
	await recordPayment(db, {
		orderId,
		kind,
		amountCents,
		paymentTypeId: cash,
		userId: null,
		now: NOW
	});

describe('balance', () => {
	it('falls as payments come in', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await pay(o.id, 'deposit', 2000);
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			paidCents: 2000,
			balanceCents: 2500
		});
		await pay(o.id, 'payment', 2500);
		expect((await getOrder(db, o.id, '2026-11-27'))!.balanceCents).toBe(0);
	});

	it('ignores a voided payment, keeping it with its reason', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const dep = await pay(o.id, 'deposit', 2500);
		await voidPayment(db, dep.id, ' typed wrong ', NOW);
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		expect(d.balanceCents).toBe(4500);
		expect(d.payments[0]).toMatchObject({ voidedAt: NOW, voidReason: 'typed wrong' });
		await expect(voidPayment(db, dep.id, 'again', NOW)).rejects.toThrow(ValidationError);
		await expect(voidPayment(db, dep.id, ' ', NOW)).rejects.toThrow(ValidationError);
	});

	it('shows overpaid after the order total is lowered', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await pay(o.id, 'payment', 4500);
		await updateOrder(db, o.id, input(3000), NOW);
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			totalCents: 3000,
			balanceCents: -1500
		});
	});

	it('snapshots the payment type label', async () => {
		const o = await createOrder(db, input(), null, NOW);
		expect(await pay(o.id, 'deposit', 100)).toMatchObject({
			paymentLabel: 'Cash',
			paymentTypeId: cash
		});
	});
});

describe('the day a payment counts', () => {
	it('is the local day of a late-evening now', async () => {
		await updateSettings(db, {
			businessName: 'Bakes',
			currency: 'USD',
			timezone: 'America/Denver',
			taxMode: 'off',
			taxRateBps: 0
		});
		const o = await createOrder(db, input(), null, NOW);
		// 2026-11-28 03:30 UTC is 8:30 pm on the 27th in Denver.
		const late = Date.UTC(2026, 10, 28, 3, 30);
		const p = await recordPayment(db, {
			orderId: o.id,
			kind: 'payment',
			amountCents: 500,
			paymentTypeId: cash,
			userId: null,
			now: late
		});
		expect(p.paidOn).toBe('2026-11-27');
		expect(p.occurredAt).toBe(Date.UTC(2026, 10, 27, 19));
	});
});

describe('cancelOrder', () => {
	it('records the refund as a negative row and cancels', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await pay(o.id, 'payment', 4500);
		await cancelOrder(db, o.id, { amountCents: 4500, paymentTypeId: cash }, null, NOW + 5);
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		expect(d).toMatchObject({ status: 'cancelled', cancelledAt: NOW + 5, paidCents: 0 });
		expect(d.payments.at(-1)).toMatchObject({ kind: 'refund', amountCents: -4500 });
	});

	it('cancels with no refund', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await cancelOrder(db, o.id, null, null, NOW);
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			status: 'cancelled',
			payments: []
		});
	});

	it('rejects a refund of 0 and leaves the order open', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await expect(
			cancelOrder(db, o.id, { amountCents: 0, paymentTypeId: cash }, null, NOW)
		).rejects.toThrow(ValidationError);
		expect((await getOrder(db, o.id, '2026-11-27'))!.status).toBe('new');
	});

	it('rejects cancelling a picked-up order', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, o.id)).run();
		try {
			await cancelOrder(db, o.id, null, null, NOW);
			expect.unreachable();
		} catch (e) {
			expect((e as ValidationError).fields.status).toBe('Move it back from Picked up first');
		}
	});

	it('allows a late refund on a cancelled order, and reopening clears cancelledAt', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await pay(o.id, 'payment', 1000);
		await cancelOrder(db, o.id, null, null, NOW);
		await pay(o.id, 'refund', 1000);
		expect((await getOrder(db, o.id, '2026-11-27'))!.paidCents).toBe(0);
		await setStatusByHand(db, o.id, 'confirmed');
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			status: 'confirmed',
			cancelledAt: null
		});
	});
});

describe('recordPayment validation', () => {
	it('refuses a date later than today in the business time zone', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const on = async (paidOn: string) =>
			await recordPayment(db, {
				orderId: o.id,
				kind: 'payment',
				amountCents: 500,
				paymentTypeId: cash,
				paidOn,
				userId: null,
				now: NOW
			});
		const today = new Date(NOW).toISOString().slice(0, 10);
		const tomorrow = new Date(NOW + 86_400_000).toISOString().slice(0, 10);
		try {
			await on(tomorrow);
			throw new Error('accepted a future date');
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields).toEqual({ paidOn: "Date can't be in the future" });
		}
		expect((await on(today)).paidOn).toBe(today);
	});

	it('needs an amount over 0 and a real payment type', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await expect(pay(o.id, 'payment', 0)).rejects.toThrow(ValidationError);
		await expect(
			recordPayment(db, {
				orderId: o.id,
				kind: 'payment',
				amountCents: 5,
				paymentTypeId: 'nope',
				userId: null,
				now: NOW
			})
		).rejects.toThrow(ValidationError);
	});
});
