import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { makeSessions, orderLines, orders, recipeStages } from '../db/schema';
import { orderNeeds, type RecipeNeed } from './needs';

// An order's status moves on its own as the kitchen makes for it: Prepping once a session is
// saved for it or something is set aside, Ready once everything is set aside or its sessions
// cover every recipe's batches still to make. Picked up and Cancelled
// never move here, and a status set by hand only moves forward.

const EPSILON = 1e-9;
const RANK = { new: 0, confirmed: 1, prepping: 2, ready: 3 } as const;
type MovingStatus = keyof typeof RANK;

/** This order's own top-level sessions (sessions made inside another are part of it). */
async function sessionsFor(db: CoreDb, orderId: string, opts: { voided: boolean }) {
	return await db
		.select()
		.from(makeSessions)
		.where(
			and(
				eq(makeSessions.orderId, orderId),
				isNull(makeSessions.parentSessionId),
				opts.voided ? undefined : isNull(makeSessions.voidedAt)
			)
		)
		.orderBy(asc(makeSessions.occurredAt), asc(makeSessions.createdAt))
		.all();
}

/** Each stop stage's position in its recipe, and whether it is the recipe's last stage. */
async function stopStages(
	db: CoreDb,
	sessions: { stopStageId: string | null; recipeId: string }[]
) {
	const ids = [...new Set(sessions.flatMap((s) => (s.stopStageId ? [s.stopStageId] : [])))];
	const recipeIds = [...new Set(sessions.map((s) => s.recipeId))];
	const out = new Map<string, { position: number; last: boolean }>();
	if (!ids.length) return out;
	const lastOf = new Map<string, number>();
	for (const s of await db
		.select({ recipeId: recipeStages.recipeId, position: recipeStages.position })
		.from(recipeStages)
		.where(inArray(recipeStages.recipeId, recipeIds))
		.all())
		lastOf.set(s.recipeId, Math.max(lastOf.get(s.recipeId) ?? -Infinity, s.position));
	for (const s of await db.select().from(recipeStages).where(inArray(recipeStages.id, ids)).all())
		out.set(s.id, { position: s.position, last: s.position === lastOf.get(s.recipeId) });
	return out;
}

/**
 * Batches made for the order, per recipe: its non-voided sessions that reached the stage the
 * order needs of that recipe (or a later one).
 */
export async function orderProgress(
	db: CoreDb,
	orderId: string,
	needs?: RecipeNeed[]
): Promise<Map<string, number>> {
	needs ??= (await orderNeeds(db, orderId)).recipes;
	const sessions = await sessionsFor(db, orderId, { voided: false });
	const stops = await stopStages(db, sessions);
	const made = new Map<string, number>();
	for (const need of needs) {
		const batches = sessions
			.filter((s) => s.recipeId === need.recipeId && s.stopStageId)
			.filter((s) => (stops.get(s.stopStageId!)?.position ?? -Infinity) >= need.stagePosition)
			.reduce((sum, s) => sum + s.batches, 0);
		made.set(need.recipeId, Math.round(batches * 1e9) / 1e9);
	}
	return made;
}

/** Whether every recipe with a known number of batches is covered; false when none is known. */
function covered(needs: RecipeNeed[], made: Map<string, number>): boolean {
	const known = needs.filter((n) => n.batches > 0);
	return known.length > 0 && known.every((n) => (made.get(n.recipeId) ?? 0) >= n.batches - EPSILON);
}

/**
 * Moves an open order's status from its make sessions and what is set aside for it:
 * - with either, to Prepping, or to Ready when everything is set aside or the sessions cover
 *   every recipe;
 * - an automatic status goes back when they no longer do (to Confirmed with neither left);
 * - a status set by hand only moves forward.
 * `now` is when it happened; nothing is timestamped yet, so it is unused for now.
 */
export async function refreshOrderStatus(db: CoreDb, orderId: string, now: number): Promise<void> {
	const o = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	if (!o || o.status === 'picked_up' || o.status === 'cancelled') return;
	const cur = o.status as MovingStatus;
	const hasSessions = (await sessionsFor(db, orderId, { voided: false })).length > 0;
	const anySetAside = !!(await db
		.select({ id: orderLines.id })
		.from(orderLines)
		.where(and(eq(orderLines.orderId, orderId), gt(orderLines.setAsideQty, 0)))
		.get());
	let target: MovingStatus | null = null;
	if (hasSessions || anySetAside) {
		const needs = await orderNeeds(db, orderId);
		const ready =
			needs.allSetAside || covered(needs.recipes, await orderProgress(db, orderId, needs.recipes));
		target = ready ? 'ready' : 'prepping';
	} else if (o.statusAuto && RANK[cur] > RANK.confirmed) target = 'confirmed';
	if (!target || target === cur) return;
	if (RANK[target] < RANK[cur] && !o.statusAuto) return;
	await db
		.update(orders)
		.set({ status: target, statusAuto: true })
		.where(eq(orders.id, orderId))
		.run();
}

export type MadeForOrder = {
	id: string;
	recipeName: string;
	batches: number;
	stopStageName: string | null;
	/** It reached the recipe's last stage. */
	finished: boolean;
	occurredAt: number;
	voided: boolean;
};

/** The sessions made for the order, oldest first, voided ones too. No money. */
export async function madeForOrder(db: CoreDb, orderId: string): Promise<MadeForOrder[]> {
	const sessions = await sessionsFor(db, orderId, { voided: true });
	const stops = await stopStages(db, sessions);
	return sessions.map((s) => ({
		id: s.id,
		recipeName: s.recipeName,
		batches: s.batches,
		stopStageName: s.stopStageName,
		finished: s.stopStageId ? (stops.get(s.stopStageId)?.last ?? false) : false,
		occurredAt: s.occurredAt,
		voided: s.voidedAt !== null
	}));
}
