import { and, asc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { AppDb } from '../db';
import { expenses, orderLines, orderPayments, orders } from '../db/schema';
import { getRecipe } from '../recipes/recipes';
import { stockByProduct } from '../products/stock';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { orderTaxShareMap, paymentsIn, pickedUpOrdersIn, ymdOf } from './rows';

export type OrderProfit = {
	kind: 'final' | 'estimate';
	salesCents: number;
	refundsCents: number;
	cogsCents: number;
	expensesCents: number;
	profitCents: number;
	costsMissing: boolean;
};

/** Live expenses tagged to this order. */
function expensesOf(db: AppDb, orderId: string): number {
	return db
		.select({ cents: expenses.businessCents })
		.from(expenses)
		.where(and(eq(expenses.orderId, orderId), isNull(expenses.voidedAt)))
		.all()
		.reduce((a, e) => a + e.cents, 0);
}

/** Refunds paid on or after the pickup date, each as negative sales (tax removed). */
function refundsOf(db: AppDb, o: typeof orders.$inferSelect): number {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const pickedOn = ymdOf(o.pickedUpAt!, tz);
	const shares = orderTaxShareMap(db, [o.id]);
	return db
		.select()
		.from(orderPayments)
		.where(
			and(
				eq(orderPayments.orderId, o.id),
				eq(orderPayments.kind, 'refund'),
				isNull(orderPayments.voidedAt)
			)
		)
		.all()
		.filter((p) => p.paidOn >= pickedOn)
		.reduce((a, p) => a + p.amountCents - (shares.get(p.id) ?? 0), 0);
}

/** What the order's items would cost today: stock average for products, recipe cost for custom. */
function estimatedCost(db: AppDb, orderId: string): { cents: number; missing: boolean } {
	const stock = stockByProduct(db);
	let cents = 0;
	let missing = false;
	for (const l of db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).all()) {
		if (l.kind === 'product' && l.productId) {
			const avg = stock.get(l.productId)?.avgCostCents ?? 0;
			if (avg > 0) cents += l.qty * avg;
			else missing = true;
		} else {
			const cost = l.recipeId ? getRecipe(db, l.recipeId)?.cost : null;
			if (!cost || cost.missingCost) missing = true;
			if (cost) cents += l.qty * cost.perItemCents;
		}
	}
	return { cents, missing };
}

function profitOf(db: AppDb, o: typeof orders.$inferSelect): OrderProfit | null {
	if (o.status === 'cancelled') return null;
	const salesCents = o.totalCents - o.taxCents;
	const expensesCents = expensesOf(db, o.id);
	if (o.status === 'picked_up' && o.pickedUpAt !== null) {
		const refundsCents = refundsOf(db, o);
		return {
			kind: 'final',
			salesCents,
			refundsCents,
			cogsCents: o.costCents,
			expensesCents,
			profitCents: salesCents + refundsCents - o.costCents - expensesCents,
			costsMissing: o.costIncomplete
		};
	}
	const est = estimatedCost(db, o.id);
	return {
		kind: 'estimate',
		salesCents,
		refundsCents: 0,
		cogsCents: est.cents,
		expensesCents,
		profitCents: salesCents - est.cents - expensesCents,
		costsMissing: est.missing
	};
}

/** The order's profit: final once picked up, an estimate before; null when cancelled. */
export function orderProfit(db: AppDb, orderId: string): OrderProfit | null {
	const o = db.select().from(orders).where(eq(orders.id, orderId)).get();
	return o ? profitOf(db, o) : null;
}

/** Orders picked up in the range with their final profit, and open orders paid toward in it. */
export function ordersInRange(
	db: AppDb,
	r: Range
): {
	pickedUp: (OrderProfit & { id: string; number: number; customer: string; pickedUpOn: string })[];
	awaiting: { id: string; number: number; customer: string; dueDate: string; paidCents: number }[];
} {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const pickedUp = pickedUpOrdersIn(db, r).map((o) => ({
		...profitOf(db, o)!,
		id: o.id,
		number: o.number,
		customer: o.customerName,
		pickedUpOn: ymdOf(o.pickedUpAt!, tz)
	}));
	const ids = [...new Set(paymentsIn(db, r).map((p) => p.orderId))];
	if (ids.length === 0) return { pickedUp, awaiting: [] };
	const open = db
		.select()
		.from(orders)
		.where(and(inArray(orders.id, ids), notInArray(orders.status, ['picked_up', 'cancelled'])))
		.orderBy(asc(orders.dueDate), asc(orders.number))
		.all();
	const paid = new Map<string, number>();
	for (const p of db
		.select()
		.from(orderPayments)
		.where(and(inArray(orderPayments.orderId, ids), isNull(orderPayments.voidedAt)))
		.all())
		paid.set(p.orderId, (paid.get(p.orderId) ?? 0) + p.amountCents);
	return {
		pickedUp,
		awaiting: open.map((o) => ({
			id: o.id,
			number: o.number,
			customer: o.customerName,
			dueDate: o.dueDate,
			paidCents: paid.get(o.id) ?? 0
		}))
	};
}
