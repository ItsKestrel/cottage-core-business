import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { orderLines, orders, recipeStages } from '../db/schema';
import { ValidationError } from '../errors';
import { getItem } from '../inventory/items';
import { packOptions } from '../products/packing';
import { stockByProduct } from '../products/stock';
import { UNITS, formatQty } from '../../units';
import { isOpen } from './orders';
import { refreshOrderStatus } from './status';

// Setting aside holds existing stock for an order. It writes no stock movements and changes no
// cost; only open orders hold, so a cancelled or picked-up order's hold simply stops counting.

/** The statuses of an open order: only these hold stock or need making. */
export const OPEN = ['new', 'confirmed', 'prepping', 'ready'] as const;

async function lineOn(db: CoreDb, orderId: string, lineId: string) {
	return await db
		.select()
		.from(orderLines)
		.where(and(eq(orderLines.id, lineId), eq(orderLines.orderId, orderId)))
		.get();
}

async function statusOf(db: CoreDb, orderId: string) {
	return (
		await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).get()
	)?.status;
}

/** Holds `qty` of a line (0 clears it). */
export async function setAside(
	db: CoreDb,
	orderId: string,
	lineId: string,
	qty: number,
	now: number
): Promise<void> {
	const line = await lineOn(db, orderId, lineId);
	if (!line) throw new ValidationError({ line: 'Line not found' });
	const status = await statusOf(db, orderId);
	if (!status || !isOpen(status)) throw new ValidationError({ setAside: 'This order is closed' });
	if (!Number.isInteger(qty) || qty < 0 || qty > line.qty)
		throw new ValidationError({ setAside: `Set aside 0 to ${line.qty}` });
	await db.update(orderLines).set({ setAsideQty: qty }).where(eq(orderLines.id, lineId)).run();
	await refreshOrderStatus(db, orderId, now);
}

/** Adds up to `add` to a line's hold, stopping at the line's qty; returns how many were added. */
export async function addSetAside(
	db: CoreDb,
	orderId: string,
	lineId: string,
	add: number,
	now: number
): Promise<{ added: number }> {
	const line = await lineOn(db, orderId, lineId);
	const status = await statusOf(db, orderId);
	if (!line || !status || !isOpen(status) || !Number.isInteger(add) || add < 1) return { added: 0 };
	const added = Math.min(add, line.qty - line.setAsideQty);
	if (added <= 0) return { added: 0 };
	await db
		.update(orderLines)
		.set({ setAsideQty: line.setAsideQty + added })
		.where(eq(orderLines.id, lineId))
		.run();
	await refreshOrderStatus(db, orderId, now);
	return { added };
}

async function held(
	db: CoreDb,
	kind: 'product' | 'custom',
	key: 'productId' | 'recipeId',
	opts: { exceptOrderId?: string }
): Promise<Map<string, number>> {
	const rows = await db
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
export async function heldByProduct(db: CoreDb, opts: { exceptOrderId?: string } = {}) {
	return await held(db, 'product', 'productId', opts);
}

/** What open orders hold on custom lines that have a recipe, by recipe id, in finished items. */
export async function heldFinishedByRecipe(db: CoreDb, opts: { exceptOrderId?: string } = {}) {
	return await held(db, 'custom', 'recipeId', opts);
}

export type LineStock = {
	/**
	 * Free count for the warning: product fresh+frozen, or finished items, less what other open
	 * orders hold and what this order's other lines of the same product or recipe hold; null for a
	 * custom line without a recipe.
	 */
	free: number | null;
	/** "In stock: 5 · 1 frozen · 2 held for other orders" (product) or "30 cookies finished, not packaged" (custom with recipe); null otherwise. */
	stockText: string | null;
	/** Packs the Pack screen could make now (product lines only; 0 otherwise). */
	packUpTo: number;
};

/**
 * What stock fits each line of an order, by line id. A line's free count also leaves room for
 * what the order's other lines of the same product (or recipe) hold, so two lines can't both
 * count the same stock; the text names other orders' holds only.
 */
export async function lineStock(db: CoreDb, orderId: string): Promise<Map<string, LineStock>> {
	const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).all();
	const others = { exceptOrderId: orderId };
	const out = new Map<string, LineStock>();
	if (!lines.length) return out;
	const heldProduct = await heldByProduct(db, others);
	const heldRecipe = await heldFinishedByRecipe(db, others);
	const stock = await stockByProduct(db);
	const upTo = new Map((await packOptions(db)).products.map((p) => [p.productId, p.upTo]));
	// What this order's other lines hold of the same product or recipe.
	const ownHeld = (line: (typeof lines)[number], key: 'productId' | 'recipeId') =>
		lines
			.filter((l) => l.id !== line.id && l.kind === line.kind && l[key] === line[key])
			.reduce((n, l) => n + l.setAsideQty, 0);
	for (const l of lines) {
		if (l.kind === 'product' && l.productId) {
			const s = stock.get(l.productId) ?? { fresh: 0, frozen: 0 };
			const held = heldProduct.get(l.productId) ?? 0;
			const parts = [`In stock: ${s.fresh}`];
			if (s.frozen !== 0) parts.push(`${s.frozen} frozen`);
			if (held !== 0) parts.push(`${held} held for other orders`);
			out.set(l.id, {
				free: Math.max(0, s.fresh + s.frozen - held - ownHeld(l, 'productId')),
				stockText: parts.join(' · '),
				packUpTo: upTo.get(l.productId) ?? 0
			});
			continue;
		}
		const finished = l.kind === 'custom' && l.recipeId ? await finishedOf(db, l.recipeId) : null;
		if (!finished) {
			out.set(l.id, { free: null, stockText: null, packUpTo: 0 });
			continue;
		}
		const shown = Math.max(0, finished.count - (heldRecipe.get(l.recipeId!) ?? 0));
		out.set(l.id, {
			free: Math.max(0, shown - ownHeld(l, 'recipeId')),
			stockText: `${formatQty(shown)} ${finished.label} finished, not packaged`,
			packUpTo: 0
		});
	}
	return out;
}

/** The finished items on hand of a recipe whose last stage stores a count; null otherwise. */
async function finishedOf(
	db: CoreDb,
	recipeId: string
): Promise<{ count: number; label: string } | null> {
	const last = (
		await db
			.select()
			.from(recipeStages)
			.where(eq(recipeStages.recipeId, recipeId))
			.orderBy(asc(recipeStages.position))
			.all()
	).at(-1);
	if (!last?.outputItemId || last.unitKind !== 'count') return null;
	const item = await getItem(db, last.outputItemId);
	if (!item) return null;
	return { count: item.onHandBase, label: last.countLabel ?? UNITS.each.label };
}
