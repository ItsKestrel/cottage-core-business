import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { AppDb } from '../db';
import { orderLines, orders } from '../db/schema';
import { ValidationError } from '../errors';
import { isOpen } from './orders';
import { refreshOrderStatus } from './status';

// Setting aside holds existing stock for an order. It writes no stock movements and changes no
// cost; only open orders hold, so a cancelled or picked-up order's hold simply stops counting.

const OPEN = ['new', 'confirmed', 'prepping', 'ready'] as const;

function lineOn(db: AppDb, orderId: string, lineId: string) {
	return db
		.select()
		.from(orderLines)
		.where(and(eq(orderLines.id, lineId), eq(orderLines.orderId, orderId)))
		.get();
}

function statusOf(db: AppDb, orderId: string) {
	return db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).get()
		?.status;
}

/** Holds `qty` of a line (0 clears it). */
export function setAside(
	db: AppDb,
	orderId: string,
	lineId: string,
	qty: number,
	now: number
): void {
	const line = lineOn(db, orderId, lineId);
	if (!line) throw new ValidationError({ line: 'Line not found' });
	const status = statusOf(db, orderId);
	if (!status || !isOpen(status)) throw new ValidationError({ setAside: 'This order is closed' });
	if (!Number.isInteger(qty) || qty < 0 || qty > line.qty)
		throw new ValidationError({ setAside: `Set aside 0 to ${line.qty}` });
	db.update(orderLines).set({ setAsideQty: qty }).where(eq(orderLines.id, lineId)).run();
	refreshOrderStatus(db, orderId, now);
}

/** Adds up to `add` to a line's hold, stopping at the line's qty; returns how many were added. */
export function addSetAside(
	db: AppDb,
	orderId: string,
	lineId: string,
	add: number,
	now: number
): { added: number } {
	const line = lineOn(db, orderId, lineId);
	const status = statusOf(db, orderId);
	if (!line || !status || !isOpen(status) || !Number.isInteger(add) || add < 1) return { added: 0 };
	const added = Math.min(add, line.qty - line.setAsideQty);
	if (added <= 0) return { added: 0 };
	db.update(orderLines)
		.set({ setAsideQty: line.setAsideQty + added })
		.where(eq(orderLines.id, lineId))
		.run();
	refreshOrderStatus(db, orderId, now);
	return { added };
}

function held(
	db: AppDb,
	kind: 'product' | 'custom',
	key: 'productId' | 'recipeId',
	opts: { exceptOrderId?: string }
): Map<string, number> {
	const rows = db
		.select({ k: orderLines[key], held: orderLines.setAsideQty })
		.from(orderLines)
		.innerJoin(orders, eq(orders.id, orderLines.orderId))
		.where(
			and(
				eq(orderLines.kind, kind),
				isNotNull(orderLines[key]),
				ne(orderLines.setAsideQty, 0),
				inArray(orders.status, [...OPEN]),
				opts.exceptOrderId ? ne(orders.id, opts.exceptOrderId) : undefined
			)
		)
		.all();
	const out = new Map<string, number>();
	for (const r of rows) out.set(r.k!, (out.get(r.k!) ?? 0) + r.held);
	return out;
}

/** What open orders hold, by product id. */
export function heldByProduct(db: AppDb, opts: { exceptOrderId?: string } = {}) {
	return held(db, 'product', 'productId', opts);
}

/** What open orders hold on custom lines that have a recipe, by recipe id, in finished items. */
export function heldFinishedByRecipe(db: AppDb, opts: { exceptOrderId?: string } = {}) {
	return held(db, 'custom', 'recipeId', opts);
}
