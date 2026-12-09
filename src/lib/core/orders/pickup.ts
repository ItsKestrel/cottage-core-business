import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { lots, orderLines, orders, recipeStages, recipes, stockMovements } from '../db/schema';
import { ValidationError } from '../errors';
import { recomputeItem } from '../inventory/ledger';
import { recomputeLot, useLot } from '../kitchen/lots';
import { returnExtras, takeExtras } from './extras';
import {
	flagIfShort,
	productAvgAt,
	recordOrderStock,
	stockByProduct,
	takeStockAt,
	voidProductMovementsFor
} from '../products/stock';

// Picking up an order takes its items: product lines out of product stock at the product's
// average, and custom lines with a recipe out of this order's own finished lots (and, for the part set aside,
// finished lots not made for another open order). Short stock
// never blocks (stock may go below zero). Moving it back voids those rows and restores the lots.

const EPSILON = 1e-9;
const tidy = (n: number) => Math.round(n * 1e9) / 1e9;

type OrderRow = typeof orders.$inferSelect;
type LineRow = typeof orderLines.$inferSelect;

async function orderRow(db: CoreDb, orderId: string): Promise<OrderRow> {
	const o = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	if (!o) throw new ValidationError({ order: 'Order not found' });
	return o;
}

const linesOf = async (db: CoreDb, orderId: string): Promise<LineRow[]> =>
	await db
		.select()
		.from(orderLines)
		.where(eq(orderLines.orderId, orderId))
		.orderBy(asc(orderLines.position))
		.all();

/** What the Picked up sheet warns about: each product it takes more of than is in stock. */
export async function pickupPreview(db: CoreDb, orderId: string): Promise<{ shortages: string[] }> {
	await orderRow(db, orderId);
	const wanted = new Map<string, { name: string; qty: number }>();
	for (const l of await linesOf(db, orderId)) {
		if (l.kind !== 'product' || !l.productId) continue;
		const cur = wanted.get(l.productId);
		if (cur) cur.qty += l.qty;
		else wanted.set(l.productId, { name: l.description, qty: l.qty });
	}
	const stock = await stockByProduct(db);
	const shortages: string[] = [];
	for (const [productId, w] of wanted) {
		const s = stock.get(productId);
		const have = s ? s.fresh + s.frozen : 0;
		if (w.qty > have)
			shortages.push(
				`Only ${have} ${w.name} in stock; this takes ${w.qty} (stock goes to ${have - w.qty})`
			);
	}
	return { shortages };
}

/** The item a recipe's last stage stores, or null when it stores nothing. */
async function lastStageItem(db: CoreDb, recipeId: string): Promise<string | null> {
	const last = (
		await db
			.select({ itemId: recipeStages.outputItemId })
			.from(recipeStages)
			.where(eq(recipeStages.recipeId, recipeId))
			.orderBy(asc(recipeStages.position))
			.all()
	).at(-1);
	return last?.itemId ?? null;
}

/**
 * Uses up this order's open finished lots of the recipe's last-stage item, oldest first, up to
 * `qty` finished items (one batch makes the recipe's yield). The cost is complete only when the
 * lots covered the whole line and all had a cost.
 */
async function takeLots(
	t: CoreDb,
	o: OrderRow,
	line: LineRow,
	userId: string | null,
	now: number
): Promise<{ unitCostCents: number | null; costCents: number }> {
	const r = line.recipeId
		? await t.select().from(recipes).where(eq(recipes.id, line.recipeId)).get()
		: undefined;
	const itemId = r ? await lastStageItem(t, r.id) : null;
	if (!r || !itemId || !(r.yieldCount > 0)) return { unitCostCents: null, costCents: 0 };
	const base = [
		eq(lots.itemId, itemId),
		eq(lots.status, 'open'),
		eq(lots.kit, false),
		isNull(lots.voidedAt)
	];
	const ordered = [asc(lots.occurredAt), asc(lots.createdAt), asc(lots.id)] as const;
	const own = await t
		.select()
		.from(lots)
		.where(and(eq(lots.orderId, o.id), ...base))
		.orderBy(...ordered)
		.all();
	// What is still needed, in batches, so lots of different batch sizes add up.
	let batchesLeft = line.qty / r.yieldCount;
	let cost = 0;
	let used = 0;
	let uncosted = false;
	const draw = async (pool: (typeof own)[number][], limitBatches: number) => {
		let limit = Math.min(limitBatches, batchesLeft);
		for (const lot of pool) {
			if (limit <= EPSILON) break;
			if (!(lot.basePerBatch > 0) || lot.remainingBase <= EPSILON) continue;
			const take = tidy(Math.min(lot.remainingBase, limit * lot.basePerBatch));
			if (take <= EPSILON) continue;
			await useLot(t, {
				lotId: lot.id,
				qtyBase: take,
				occurredAt: now,
				userId,
				orderLineId: line.id,
				note: `Picked up with order #${o.number}`
			});
			used += take;
			if (lot.unitCostCents === null) uncosted = true;
			else cost += take * lot.unitCostCents;
			const batches = take / lot.basePerBatch;
			batchesLeft = tidy(batchesLeft - batches);
			limit = tidy(limit - batches);
		}
	};
	await draw(own, batchesLeft);
	// A set-aside line also takes finished stock not made for an open order, up to the held count.
	if (line.setAsideQty > 0 && batchesLeft > EPSILON) {
		const closed = t
			.select({ id: orders.id })
			.from(orders)
			.where(inArray(orders.status, ['picked_up', 'cancelled']));
		const spare = await t
			.select()
			.from(lots)
			.where(and(or(isNull(lots.orderId), inArray(lots.orderId, closed)), ...base))
			.orderBy(...ordered)
			.all();
		await draw(spare, line.setAsideQty / r.yieldCount);
	}
	const complete = used > 0 && !uncosted && batchesLeft <= EPSILON;
	return { unitCostCents: complete ? cost / line.qty : null, costCents: cost };
}

/**
 * Marks an order picked up (or delivered: the same status). Product lines take stock at the
 * product's average now; custom lines with a recipe use this order's finished lots, and a
 * set-aside custom line may also use finished lots not made for an open order; custom lines
 * without a recipe cost their rough cost, or nothing without one. The order's cost is incomplete when any line has no unit cost.
 */
export async function pickUpOrder(
	db: CoreDb,
	orderId: string,
	userId: string | null,
	now: number
): Promise<void> {
	await withTransaction(db, async (t) => {
		const o = await orderRow(t, orderId);
		if (o.status === 'picked_up') throw new ValidationError({ status: 'Already picked up' });
		if (o.status === 'cancelled')
			throw new ValidationError({ status: 'Reopen the order to pick it up' });
		const touchedItems = new Set<string>();
		let total = 0;
		let incomplete = false;
		for (const line of await linesOf(t, orderId)) {
			let unit: number | null = null;
			let cost = 0;
			if (line.kind === 'product' && line.productId) {
				const avg = await productAvgAt(t, line.productId, now);
				unit = avg > 0 ? avg : null;
				cost = unit === null ? 0 : line.qty * unit;
				await recordOrderStock(t, {
					productId: line.productId,
					orderLineId: line.id,
					...(await takeStockAt(t, line.productId, line.qty, now)),
					unitCostCents: unit,
					occurredAt: now,
					userId
				});
				await flagIfShort(t, line.productId, now);
			} else if (line.kind === 'custom' && line.recipeId) {
				const r = await takeLots(t, o, line, userId, now);
				unit = r.unitCostCents;
				cost = r.costCents;
				const itemId = await lastStageItem(t, line.recipeId);
				if (itemId) touchedItems.add(itemId);
			} else if (line.kind === 'custom' && line.roughCostCents !== null) {
				unit = line.roughCostCents;
				cost = line.qty * unit;
			}
			if (unit === null) incomplete = true;
			total += cost;
			await t
				.update(orderLines)
				.set({ unitCostCents: unit, costCents: cost })
				.where(eq(orderLines.id, line.id))
				.run();
		}
		// Free extras come out of stock now too, and cost the order.
		const extras = await takeExtras(t, o, userId, now);
		total += extras.costCents;
		if (!extras.complete) incomplete = true;
		for (const itemId of touchedItems) await recomputeItem(t, itemId);
		await t
			.update(orders)
			.set({
				status: 'picked_up',
				statusAuto: false,
				pickedUpAt: now,
				costCents: total,
				costIncomplete: incomplete
			})
			.where(eq(orders.id, orderId))
			.run();
	});
}

/**
 * Moves a picked-up order back to Ready: voids its stock rows (the products recompute), restores
 * the lots it used, and clears the line costs. The rows stay, voided with the reason.
 */
export async function undoPickup(
	db: CoreDb,
	orderId: string,
	reason: string,
	now: number
): Promise<void> {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Give a reason' });
	await withTransaction(db, async (t) => {
		const o = await orderRow(t, orderId);
		if (o.status !== 'picked_up') throw new ValidationError({ status: 'It is not picked up' });
		const lines = await linesOf(t, orderId);
		await voidProductMovementsFor(
			t,
			'orderLine',
			lines.map((l) => l.id),
			why,
			now
		);
		// The lots the custom lines used.
		if (lines.length) {
			const uses = and(
				inArray(
					stockMovements.orderLineId,
					lines.map((l) => l.id)
				),
				eq(stockMovements.type, 'lot_use'),
				isNull(stockMovements.voidedAt)
			);
			const rows = await t
				.select({ lotId: stockMovements.lotId, itemId: stockMovements.itemId })
				.from(stockMovements)
				.where(uses)
				.all();
			await t.update(stockMovements).set({ voidedAt: now, voidReason: why }).where(uses).run();
			for (const lotId of new Set(rows.map((r) => r.lotId!))) await recomputeLot(t, lotId);
			for (const itemId of new Set(rows.map((r) => r.itemId))) await recomputeItem(t, itemId);
		}
		await returnExtras(t, orderId, why, now);
		await t
			.update(orderLines)
			.set({ unitCostCents: null, costCents: 0 })
			.where(eq(orderLines.orderId, orderId))
			.run();
		await t
			.update(orders)
			.set({
				status: 'ready',
				statusAuto: false,
				pickedUpAt: null,
				costCents: 0,
				costIncomplete: false
			})
			.where(eq(orders.id, orderId))
			.run();
	});
}
