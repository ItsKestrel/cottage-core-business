import { and, asc, eq, gte, inArray, isNull, lt, lte } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { orderPayments, orders, sales } from '../db/schema';
import type { OrderPaymentRow, OrderRow } from '../orders/orders';
import type { SaleRow } from '../selling/sales';
import { getSettings } from '../settings';
import { todayYmd } from '../../dates';
import { taxShares } from '../../report-math';
import type { Range } from '../../report-period';

const DAY = 86_400_000;

/** The business date (YYYY-MM-DD) of a moment. */
export function ymdOf(at: number, timeZone: string): string {
	return todayYmd(timeZone, new Date(at));
}

const tzOf = (db: CoreDb) => getSettings(db)?.timezone ?? 'UTC';

/** A range's UTC window, widened so every business date inside it is covered; filter exactly after. */
export function rangeWindow(r: Range): { from: number; to: number } {
	const [fy, fm, fd] = r.from.split('-').map(Number);
	const [ty, tm, td] = r.to.split('-').map(Number);
	return { from: Date.UTC(fy, fm - 1, fd) - 2 * DAY, to: Date.UTC(ty, tm - 1, td) + 3 * DAY };
}

/** Live sales whose business date falls in the range; `includeVoided` adds the voided ones (for CSV). */
export function salesIn(db: CoreDb, r: Range, opts: { includeVoided?: boolean } = {}): SaleRow[] {
	const tz = tzOf(db);
	const { from: lo, to: hi } = rangeWindow(r);
	return db
		.select()
		.from(sales)
		.where(
			and(
				gte(sales.occurredAt, lo),
				lt(sales.occurredAt, hi),
				opts.includeVoided ? undefined : isNull(sales.voidedAt)
			)
		)
		.orderBy(asc(sales.occurredAt))
		.all()
		.filter((s) => {
			const d = ymdOf(s.occurredAt, tz);
			return d >= r.from && d <= r.to;
		});
}

/** Picked-up orders whose pickup business date falls in the range. */
export function pickedUpOrdersIn(db: CoreDb, r: Range): OrderRow[] {
	const tz = tzOf(db);
	const { from: lo, to: hi } = rangeWindow(r);
	return db
		.select()
		.from(orders)
		.where(
			and(eq(orders.status, 'picked_up'), gte(orders.pickedUpAt, lo), lt(orders.pickedUpAt, hi))
		)
		.orderBy(asc(orders.pickedUpAt))
		.all()
		.filter((o) => {
			const d = ymdOf(o.pickedUpAt!, tz);
			return d >= r.from && d <= r.to;
		});
}

/** Live order payments (including refunds) paid on a date in the range; `includeVoided` adds the voided ones. */
export function paymentsIn(
	db: CoreDb,
	r: Range,
	opts: { includeVoided?: boolean } = {}
): OrderPaymentRow[] {
	return db
		.select()
		.from(orderPayments)
		.where(
			and(
				gte(orderPayments.paidOn, r.from),
				lte(orderPayments.paidOn, r.to),
				opts.includeVoided ? undefined : isNull(orderPayments.voidedAt)
			)
		)
		.orderBy(asc(orderPayments.occurredAt), asc(orderPayments.createdAt))
		.all();
}

/** Each live payment's share of its order's sales tax: payment id to cents. */
export function orderTaxShareMap(db: CoreDb, orderIds: string[]): Map<string, number> {
	const shares = new Map<string, number>();
	if (orderIds.length === 0) return shares;
	const orderRows = db.select().from(orders).where(inArray(orders.id, orderIds)).all();
	const payments = db
		.select()
		.from(orderPayments)
		.where(and(inArray(orderPayments.orderId, orderIds), isNull(orderPayments.voidedAt)))
		.orderBy(asc(orderPayments.occurredAt), asc(orderPayments.createdAt))
		.all();
	for (const o of orderRows) {
		const mine = payments.filter((p) => p.orderId === o.id);
		for (const [id, share] of taxShares(mine, o.taxCents, o.totalCents)) shares.set(id, share);
	}
	return shares;
}

/**
 * The refunds that count as negative sales: live refunds on picked-up orders paid on or after the
 * pickup business date, each less its share of tax. A refund before pickup only lowers Income.
 */
export function refundsAfterPickup(
	db: CoreDb,
	payments: OrderPaymentRow[]
): { orderId: string; paidOn: string; cents: number }[] {
	const refunds = payments.filter((p) => p.kind === 'refund' && p.voidedAt === null);
	if (refunds.length === 0) return [];
	const tz = tzOf(db);
	const ids = [...new Set(refunds.map((p) => p.orderId))];
	const orderById = new Map(
		db
			.select()
			.from(orders)
			.where(inArray(orders.id, ids))
			.all()
			.map((o) => [o.id, o])
	);
	const shares = orderTaxShareMap(db, ids);
	const out: { orderId: string; paidOn: string; cents: number }[] = [];
	for (const p of refunds) {
		const o = orderById.get(p.orderId);
		if (!o || o.status !== 'picked_up' || o.pickedUpAt === null) continue;
		if (p.paidOn < ymdOf(o.pickedUpAt, tz)) continue;
		out.push({ orderId: o.id, paidOn: p.paidOn, cents: p.amountCents - (shares.get(p.id) ?? 0) });
	}
	return out;
}
