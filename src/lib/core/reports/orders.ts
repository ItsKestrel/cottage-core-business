import { and, asc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { expenses, orderLines, orderPayments, orders } from '../db/schema';
import { getRecipe } from '../recipes/recipes';
import { extrasEstimate } from '../orders/extras';
import { productCost } from '../products/contents';
import { stockByProduct } from '../products/stock';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { paymentsIn, pickedUpOrdersIn, refundsAfterPickup, ymdOf } from './rows';
import { mapSeq } from '../async';

export type OrderProfit = {
	kind: 'final' | 'estimate';
	salesCents: number;
	refundsCents: number;
	cogsCents: number;
	expensesCents: number;
	profitCents: number;
	costsMissing: boolean;
	/** Descriptions of the lines an estimate has no cost for, in line order; [] once final. */
	missingItems: string[];
};

/** Live expenses tagged to this order. */
async function expensesOf(db: CoreDb, orderId: string): Promise<number> {
	return (await db
		.select({ cents: expenses.businessCents })
		.from(expenses)
		.where(and(eq(expenses.orderId, orderId), isNull(expenses.voidedAt)))
		.all())
		.reduce((a, e) => a + e.cents, 0);
}

/** Refunds paid on or after the pickup date, each as negative sales (tax removed). */
async function refundsOf(db: CoreDb, o: typeof orders.$inferSelect): Promise<number> {
	const refunds = await db
		.select()
		.from(orderPayments)
		.where(
			and(
				eq(orderPayments.orderId, o.id),
				eq(orderPayments.kind, 'refund'),
				isNull(orderPayments.voidedAt)
			)
		)
		.all();
	return (await refundsAfterPickup(db, refunds)).reduce((a, f) => a + f.cents, 0);
}

/**
 * What the order's items would cost today. A product uses its packaged stock's average; with none
 * packaged (or a 0 average) it uses its cost from its contents, as the product page shows. A
 * custom line uses its recipe's cost, or with no recipe the owner's rough cost. Lines with no cost are named in `missing`.
 */
async function estimatedCost(db: CoreDb, orderId: string): Promise<{ cents: number; missing: string[] }> {
	const stock = await stockByProduct(db);
	let cents = 0;
	const missing: string[] = [];
	const miss = (description: string) => {
		if (!missing.includes(description)) missing.push(description);
	};
	const lines = await db
		.select()
		.from(orderLines)
		.where(eq(orderLines.orderId, orderId))
		.orderBy(asc(orderLines.position))
		.all();
	for (const l of lines) {
		if (l.kind === 'product' && l.productId) {
			const s = stock.get(l.productId);
			if (s && s.fresh + s.frozen > 0 && s.avgCostCents > 0) {
				cents += l.qty * s.avgCostCents;
				continue;
			}
			const pc = await productCost(db, l.productId);
			if (pc && pc.centsPerPack > 0) cents += l.qty * pc.centsPerPack;
			if (!pc || !(pc.centsPerPack > 0) || pc.incomplete) miss(l.description);
		} else if (l.recipeId) {
			const cost = (await getRecipe(db, l.recipeId))?.cost;
			if (!cost || cost.missingCost) miss(l.description);
			if (cost) cents += l.qty * cost.perItemCents;
		} else if (l.roughCostCents !== null) cents += l.qty * l.roughCostCents;
		else miss(l.description);
	}
	const extras = await extrasEstimate(db, orderId);
	cents += extras.cents;
	for (const name of extras.missing) miss(name);
	return { cents, missing };
}

async function profitOf(db: CoreDb, o: typeof orders.$inferSelect): Promise<OrderProfit | null> {
	if (o.status === 'cancelled') return null;
	const salesCents = o.totalCents - o.taxCents;
	const expensesCents = await expensesOf(db, o.id);
	if (o.status === 'picked_up' && o.pickedUpAt !== null) {
		const refundsCents = await refundsOf(db, o);
		return {
			kind: 'final',
			salesCents,
			refundsCents,
			cogsCents: o.costCents,
			expensesCents,
			profitCents: salesCents + refundsCents - o.costCents - expensesCents,
			costsMissing: o.costIncomplete,
			missingItems: []
		};
	}
	const est = await estimatedCost(db, o.id);
	return {
		kind: 'estimate',
		salesCents,
		refundsCents: 0,
		cogsCents: est.cents,
		expensesCents,
		profitCents: salesCents - est.cents - expensesCents,
		costsMissing: est.missing.length > 0,
		missingItems: est.missing
	};
}

/** The order's profit: final once picked up, an estimate before; null when cancelled. */
export async function orderProfit(db: CoreDb, orderId: string): Promise<OrderProfit | null> {
	const o = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	return o ? await profitOf(db, o) : null;
}

/** Orders picked up in the range with their final profit, and open orders paid toward in it. */
export async function ordersInRange(
	db: CoreDb,
	r: Range
): Promise<{
	pickedUp: (OrderProfit & { id: string; number: number; customer: string; pickedUpOn: string })[];
	awaiting: { id: string; number: number; customer: string; dueDate: string; paidCents: number }[];
}> {
	const tz = (await getSettings(db))?.timezone ?? 'UTC';
	const pickedUp = await mapSeq((await pickedUpOrdersIn(db, r)), async (o) => ({
		...(await profitOf(db, o))!,
		id: o.id,
		number: o.number,
		customer: o.customerName,
		pickedUpOn: ymdOf(o.pickedUpAt!, tz)
	}));
	// Deposits and payments taken in the period; a refund alone doesn't make an order awaiting pickup.
	const ids = [
		...new Set(
			(await paymentsIn(db, r))
				.filter((p) => p.kind !== 'refund')
				.map((p) => p.orderId)
		)
	];
	if (ids.length === 0) return { pickedUp, awaiting: [] };
	const open = await db
		.select()
		.from(orders)
		.where(and(inArray(orders.id, ids), notInArray(orders.status, ['picked_up', 'cancelled'])))
		.orderBy(asc(orders.dueDate), asc(orders.number))
		.all();
	const paid = new Map<string, number>();
	for (const p of await db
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
