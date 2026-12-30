import { and, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { orderPayments, orders, paymentTypes } from '../db/schema';
import { ValidationError } from '../errors';
import { getSettings } from '../settings';
import { localNoonUtc, todayYmd } from '../../dates';
import type { OrderPaymentRow } from './orders';
import { newId } from '../action-scope';

export type PaymentKind = 'deposit' | 'payment' | 'refund';
export const PAYMENT_KINDS: readonly PaymentKind[] = ['deposit', 'payment', 'refund'];

export type PaymentInput = {
	orderId: string;
	kind: PaymentKind;
	/** More than 0 as typed; a refund is stored negated. */
	amountCents: number;
	paymentTypeId: string;
	/** YYYY-MM-DD in the business time zone; today when left out. */
	paidOn?: string | null;
	userId: string | null;
	now: number;
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(s: string): [number, number, number] | null {
	const m = DATE.exec(s);
	if (!m) return null;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.toISOString().slice(0, 10) === s ? [y, mo, d] : null;
}

/**
 * Records money in (deposit or payment) or out (refund) on an order. Allowed on any status,
 * so a late refund on a cancelled order works. The payment type's label is kept as it was.
 */
export async function recordPayment(db: CoreDb, input: PaymentInput): Promise<OrderPaymentRow> {
	const errors: Record<string, string> = {};
	if (!(await db.select({ id: orders.id }).from(orders).where(eq(orders.id, input.orderId)).get()))
		errors.order = 'Order not found';
	if (!PAYMENT_KINDS.includes(input.kind)) errors.kind = 'Choose Deposit, Payment or Refund';
	if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
		errors.amount = 'Enter an amount more than 0';
	const type = await db
		.select()
		.from(paymentTypes)
		.where(eq(paymentTypes.id, input.paymentTypeId))
		.get();
	if (!type) errors.paymentType = 'Choose how they paid';
	const tz = (await getSettings(db))?.timezone ?? 'UTC';
	const today = todayYmd(tz, new Date(input.now));
	const paidOn = input.paidOn || today;
	const parts = parseDate(paidOn);
	if (!parts) errors.paidOn = 'Enter a date';
	else if (paidOn > today) errors.paidOn = "Date can't be in the future";
	if (Object.keys(errors).length || !type || !parts) throw new ValidationError(errors);
	return await db
		.insert(orderPayments)
		.values({
			id: newId('order-payment'),
			orderId: input.orderId,
			kind: input.kind,
			amountCents: input.kind === 'refund' ? -input.amountCents : input.amountCents,
			paymentTypeId: type.id,
			paymentLabel: type.label,
			paidOn,
			occurredAt: localNoonUtc(parts[0], parts[1], parts[2], tz),
			createdAt: input.now,
			createdBy: input.userId
		})
		.returning()
		.get();
}

/** Voids a payment with a reason; it stays on the order but stops counting. */
export async function voidPayment(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<void> {
	const why = reason.trim();
	if (why === '') throw new ValidationError({ reason: 'Say why you are voiding it' });
	const p = await db.select().from(orderPayments).where(eq(orderPayments.id, id)).get();
	if (!p) throw new ValidationError({ payment: 'Payment not found' });
	if (p.voidedAt) throw new ValidationError({ payment: 'Already voided' });
	await db
		.update(orderPayments)
		.set({ voidedAt: now, voidReason: why })
		.where(and(eq(orderPayments.id, id)))
		.run();
}

/**
 * Cancels an order, and records a refund when asked. A picked-up order has to be moved back
 * first.
 */
export async function cancelOrder(
	db: CoreDb,
	orderId: string,
	refund: { amountCents: number; paymentTypeId: string } | null,
	userId: string | null,
	now: number
): Promise<void> {
	const o = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	if (!o) throw new ValidationError({ order: 'Order not found' });
	if (o.status === 'picked_up')
		throw new ValidationError({ status: 'Move it back from Picked up first' });
	if (o.status === 'cancelled') throw new ValidationError({ status: 'Already cancelled' });
	await withTransaction(db, async (tx) => {
		// Validate the refund first so a bad one leaves the order as it was.
		if (refund)
			await recordPayment(tx, {
				orderId,
				kind: 'refund',
				amountCents: refund.amountCents,
				paymentTypeId: refund.paymentTypeId,
				userId,
				now
			});
		await tx
			.update(orders)
			.set({ status: 'cancelled', statusAuto: false, cancelledAt: now })
			.where(eq(orders.id, orderId))
			.run();
	});
}
