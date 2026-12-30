import { asc, eq, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { items, orderExtras, orders } from '../db/schema';
import { ValidationError } from '../errors';
import { itemAmountErrors } from '../events/supplies';
import { isNoCost } from '../inventory/ledger';
import { takeStock, usedCost, voidTaken } from '../inventory/take';
import { UNITS, formatQty, type UnitId } from '../../units';
import { clock, newId } from '../action-scope';

// Items given free with an order (a drizzle, a sampler of toppings): item and amount, no price.
// They count in the order's needs, come out of stock at pickup, and their cost is the order's.

export type ExtraInput = { itemId: string; qty: number; unit: UnitId };

export type ExtraView = { id: string; itemId: string; name: string; amountText: string };

const EPSILON = 1e-9;
const link = (id: string) => ({ orderExtraId: id });

type ExtraRow = typeof orderExtras.$inferSelect;

/** Refuses a change once the order is picked up or cancelled. */
async function assertOpen(db: CoreDb, orderId: string): Promise<typeof orders.$inferSelect> {
	const o = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	if (!o) throw new ValidationError({ order: 'Order not found' });
	if (o.status === 'picked_up')
		throw new ValidationError({ extra: 'Move the order back from Picked up first' });
	if (o.status === 'cancelled') throw new ValidationError({ extra: 'Reopen the order first' });
	return o;
}

async function rowsOf(db: CoreDb, orderId: string): Promise<ExtraRow[]> {
	return await db
		.select()
		.from(orderExtras)
		.where(eq(orderExtras.orderId, orderId))
		.orderBy(asc(orderExtras.position))
		.all();
}

export async function listExtras(db: CoreDb, orderId: string): Promise<ExtraView[]> {
	return (
		await db
			.select({ x: orderExtras, name: items.name })
			.from(orderExtras)
			.innerJoin(items, eq(items.id, orderExtras.itemId))
			.where(eq(orderExtras.orderId, orderId))
			.orderBy(asc(orderExtras.position))
			.all()
	).map(({ x, name }) => ({
		id: x.id,
		itemId: x.itemId,
		name,
		amountText: `${formatQty(x.qty)} ${UNITS[x.unit as UnitId].label}`
	}));
}

export async function addExtra(db: CoreDb, orderId: string, input: ExtraInput): Promise<void> {
	await withTransaction(db, async (t) => {
		await assertOpen(t, orderId);
		const errors: Record<string, string> = {};
		const ok = await itemAmountErrors(t, input, errors);
		if (!ok) throw new ValidationError(errors);
		const last =
			(
				await t
					.select({ m: max(orderExtras.position) })
					.from(orderExtras)
					.where(eq(orderExtras.orderId, orderId))
					.get()
			)?.m ?? 0;
		await t
			.insert(orderExtras)
			.values({
				id: newId('order-extra'),
				orderId,
				itemId: input.itemId,
				position: last + 1,
				qty: input.qty,
				unit: input.unit,
				qtyBase: ok.qtyBase,
				createdAt: clock()
			})
			.run();
	});
}

export async function removeExtra(db: CoreDb, id: string): Promise<void> {
	await withTransaction(db, async (t) => {
		const row = await t.select().from(orderExtras).where(eq(orderExtras.id, id)).get();
		if (!row) throw new ValidationError({ extra: 'Extra not found' });
		await assertOpen(t, row.orderId);
		await t.delete(orderExtras).where(eq(orderExtras.id, id)).run();
	});
}

/** Item id to the amount (in its base unit) the order's extras use. */
export async function extraNeeds(db: CoreDb, orderId: string): Promise<Map<string, number>> {
	const out = new Map<string, number>();
	for (const x of await rowsOf(db, orderId))
		out.set(x.itemId, (out.get(x.itemId) ?? 0) + x.qtyBase);
	return out;
}

/**
 * Takes the order's extras out of stock at pickup. Runs inside the caller's transaction; returns
 * their cost and whether every cost is known (a made item short in its lots is not).
 */
export async function takeExtras(
	t: CoreDb,
	o: { id: string; number: number },
	userId: string | null,
	now: number
): Promise<{ costCents: number; complete: boolean }> {
	let costCents = 0;
	let complete = true;
	for (const x of await rowsOf(t, o.id)) {
		const r = await takeStock(t, {
			itemId: x.itemId,
			qtyBase: x.qtyBase,
			link: link(x.id),
			at: now,
			userId,
			note: `Extra with order #${o.number}`
		});
		costCents += r.costCents;
		if (!r.costKnown || r.takenBase < x.qtyBase - EPSILON) complete = false;
	}
	return { costCents, complete };
}

/** Puts back what the order's extras took at pickup. Runs inside the caller's transaction. */
export async function returnExtras(
	t: CoreDb,
	orderId: string,
	reason: string,
	now: number
): Promise<void> {
	for (const x of await rowsOf(t, orderId)) await voidTaken(t, link(x.id), reason, now);
}

/** What the extras took at pickup and its cost; incomplete as at pickup. */
export async function extrasCost(
	db: CoreDb,
	orderId: string
): Promise<{ costCents: number; complete: boolean }> {
	let costCents = 0;
	let complete = true;
	for (const x of await rowsOf(db, orderId)) {
		const u = await usedCost(db, link(x.id));
		costCents += u.costCents;
		if (!u.costKnown || u.takenBase < x.qtyBase - EPSILON) complete = false;
	}
	return { costCents, complete };
}

/** What the extras would cost today, at each item's average; items with no cost are named. */
export async function extrasEstimate(
	db: CoreDb,
	orderId: string
): Promise<{ cents: number; missing: string[] }> {
	let cents = 0;
	const missing: string[] = [];
	for (const x of await rowsOf(db, orderId)) {
		const item = await db.select().from(items).where(eq(items.id, x.itemId)).get();
		if (!item) continue;
		cents += x.qtyBase * item.avgCostCentsPerBase;
		if (
			!(item.avgCostCentsPerBase > 0) &&
			!(await isNoCost(db, item.id)) &&
			!missing.includes(item.name)
		)
			missing.push(item.name);
	}
	return { cents, missing };
}
