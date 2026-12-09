import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	eventSupplies,
	events,
	lotMoves,
	lots,
	makeSessionLines,
	makeSessions,
	orderExtras,
	orderLines,
	orders,
	stockMovements
} from '../db/schema';
import { ValidationError } from '../errors';
import { recomputeItem } from '../inventory/ledger';
import { refreshOrderStatus } from '../orders/status';
import { recipeOutline, type OutlineLink, type OutlineStage } from '../recipes/outline';
import {
	getLot,
	lotAmountText,
	openLots,
	recomputeLot,
	type LotLocation,
	type LotView
} from './lots';
import {
	canStopAt,
	chainOrder,
	defaultLocation,
	isStartStage,
	linkNeed,
	pathWithin,
	resolveStart,
	round9,
	storeSetup,
	type SessionStart
} from './make-plan';
import { mapSeq } from '../async';

export { saveSession, type LinkChoice, type SaveInput, type SaveResult } from './make-save';
export { defaultLocation, type SessionStart, type StartLot } from './make-plan';

// Make sessions: where to start, what's left to make, and voids. Starting points and plans are
// for Make pages and carry no money; getSession and listSessions are for owner pages.

export type StartingPoints = {
	recipe: { id: string; name: string; yieldCount: number };
	sections: {
		stageId: string;
		recipeId: string;
		recipeName: string;
		stageName: string;
		lots: LotView[];
	}[];
	finished: { itemName: string; amountText: string } | null;
};

/** The storing stages a session can start from, each with its open lots, in the order made. */
export async function startingPoints(db: CoreDb, recipeId: string): Promise<StartingPoints | null> {
	const outline = await recipeOutline(db, recipeId, 1);
	if (!outline) return null;
	const sections = await mapSeq(chainOrder(outline.blocks).filter(isStartStage), async (n) => ({
		stageId: n.stage.stageId,
		recipeId: n.stage.recipeId,
		recipeName: n.stage.recipeName,
		stageName: n.stage.name,
		lots: await openLots(db, { itemIds: [n.stage.output!.itemId] })
	}));
	const last = outline.blocks.at(-1);
	let finished: StartingPoints['finished'] = null;
	if (last?.output) {
		const total = (await openLots(db, { itemIds: [last.output.itemId] })).reduce(
			(s, l) => s + l.remainingBase,
			0
		);
		const label = (await storeSetup(db, last.stageId))?.unitLabel ?? last.output.unitLabel;
		finished = { itemName: last.output.name, amountText: lotAmountText(round9(total), label) };
	}
	return {
		recipe: { id: outline.recipeId, name: outline.recipeName, yieldCount: outline.yieldCount },
		sections,
		finished
	};
}

export type PlanStage = Omit<OutlineStage, 'links'> & {
	done: boolean;
	links: (Omit<OutlineLink, 'stages'> & { stages: PlanStage[] })[];
};

export type SessionStop = {
	stageId: string;
	label: string;
	outputName: string;
	/** The singular unit the count is in: batch, a count label, g or ml. */
	unitLabel: string;
	/** Null for a weight or volume stage with no amount per batch yet. */
	expectedBase: number | null;
	kit: boolean;
	defaultLocation: LotLocation;
};

export type SessionPlan = {
	recipeId: string;
	recipeName: string;
	batches: number;
	startStageId: string | null;
	blocks: PlanStage[];
	stops: SessionStop[];
	linkChoices: { lineKey: string; itemName: string; neededBase: number; lots: LotView[] }[];
};

/** Done flags: the main order up to the start, and a nested link's stages with their stage. */
function markDone(stages: OutlineStage[], done: Set<string>, inherited = false): PlanStage[] {
	return stages.map((s, i) => {
		const isDone = inherited || done.has(s.stageId);
		return {
			...s,
			done: isDone,
			links: s.links.map((l) => ({
				...l,
				stages: markDone(l.stages, done, i === 0 ? inherited : isDone)
			}))
		};
	});
}

/** What's left to make from a start, the places you can stop, and the linked items to choose. */
export async function planSession(db: CoreDb, start: SessionStart): Promise<SessionPlan> {
	const r = await resolveStart(db, start);
	const outline = (await recipeOutline(db, start.recipeId, r.batches))!;
	const order = chainOrder(outline.blocks);
	const startIdx = r.start ? order.findIndex((n) => n.stage.stageId === r.start!.stageId) : -1;
	const done = new Set(order.slice(0, startIdx + 1).map((n) => n.stage.stageId));
	const startNode = startIdx >= 0 ? order[startIdx] : null;

	const stops: SessionStop[] = [];
	for (const [i, n] of order.entries()) {
		if (i <= startIdx || !n.stage.stores || !n.stage.output || !canStopAt(n, startNode)) continue;
		const setup = await storeSetup(db, n.stage.stageId);
		if (!setup) continue;
		const batches = n.path.length ? n.path.at(-1)!.batches : r.batches;
		const name = n.stage.output.name;
		stops.push({
			stageId: n.stage.stageId,
			label: i === order.length - 1 ? `Finish - store ${name}` : `Stop here - store ${name}`,
			outputName: name,
			unitLabel: setup.unitLabel,
			expectedBase: setup.basePerBatch === null ? null : round9(batches * setup.basePerBatch),
			kit: setup.kit,
			defaultLocation: await defaultLocation(db, setup.itemId, setup.kit)
		});
	}

	const linkChoices: SessionPlan['linkChoices'] = [];
	for (const n of order) {
		if (done.has(n.stage.stageId)) continue;
		for (const link of n.stage.links) {
			if (n.first) {
				// A first-stage chain is made inline from scratch; from lots, only a chain after the
				// one the start is in is a choice.
				// A chain inside a sibling chain (not on the start's path) is made from scratch too.
				if (!startNode || !pathWithin(n.path, startNode.path)) continue;
				if (inChainPath(startNode.path, link) || done.has(link.stages.at(-1)!.stageId)) continue;
			}
			const batches = n.path.length ? n.path.at(-1)!.batches : r.batches;
			linkChoices.push({
				lineKey: link.lineKey,
				itemName: link.itemName,
				neededBase: await linkNeed(db, link, batches),
				lots: await openLots(db, { itemIds: [link.itemId] })
			});
		}
	}

	return {
		recipeId: outline.recipeId,
		recipeName: outline.recipeName,
		batches: r.batches,
		startStageId: r.start?.stageId ?? null,
		blocks: markDone(outline.blocks, done),
		stops,
		linkChoices
	};
}

const inChainPath = (path: OutlineLink[], link: OutlineLink) =>
	path.some((l) => l.lineKey === link.lineKey);

// ---- Voids -------------------------------------------------------------------------------

/** The session and every session made inside it, parent first. */
async function sessionGroup(db: CoreDb, id: string): Promise<string[]> {
	const ids = [id];
	for (let i = 0; i < ids.length; i++)
		for (const c of await db
			.select({ id: makeSessions.id })
			.from(makeSessions)
			.where(eq(makeSessions.parentSessionId, ids[i]))
			.all())
			ids.push(c.id);
	return ids;
}

/**
 * Voids a session with the sessions made inside it, as one: restores what they used and voids
 * the lots they stored. Refused while any of those lots has been used outside the group, or
 * returned or written off (parent-first rule).
 */
export async function voidSession(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<void> {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Give a reason for voiding' });
	await withTransaction(db, async (t) => {
		const session = await t.select().from(makeSessions).where(eq(makeSessions.id, id)).get();
		if (!session) throw new ValidationError({ session: 'Session not found' });
		if (session.voidedAt !== null)
			throw new ValidationError({ session: 'This session is already voided' });
		if (session.parentSessionId)
			throw new ValidationError({ session: 'Void the session it was made in' });
		const group = await sessionGroup(t, id);
		const lineIds = new Set(
			(
				await t
					.select({ id: makeSessionLines.id })
					.from(makeSessionLines)
					.where(inArray(makeSessionLines.sessionId, group))
					.all()
			).map((l) => l.id)
		);
		const made = await t
			.select({ id: lots.id, itemId: lots.itemId })
			.from(lots)
			.where(and(inArray(lots.sessionId, group), isNull(lots.voidedAt)))
			.all();
		const madeIds = made.map((l) => l.id);
		const onMade = madeIds.length
			? await t
					.select()
					.from(stockMovements)
					.where(and(inArray(stockMovements.lotId, madeIds), isNull(stockMovements.voidedAt)))
					.all()
			: [];
		const outside = onMade.filter(
			(m) =>
				m.type === 'lot_out' ||
				m.type === 'kit_return' ||
				(m.type === 'lot_use' && !(m.makeLineId && lineIds.has(m.makeLineId)))
		);
		if (outside.some((m) => m.packLineId))
			throw new ValidationError({ session: 'Void the pack that used this first' });
		// A picked-up order's pickup used the lot: the order has to move back first.
		const picked = outside.find((m) => m.type === 'lot_use' && m.orderLineId && !m.makeLineId);
		if (picked) {
			const o = await t
				.select({ number: orders.number })
				.from(orderLines)
				.innerJoin(orders, eq(orders.id, orderLines.orderId))
				.where(eq(orderLines.id, picked.orderLineId!))
				.get();
			throw new ValidationError({
				session: o
					? `Move order #${o.number} back from Picked up first`
					: 'Move the order back from Picked up first'
			});
		}
		// An event's supply or an order's extra took from the lot: undo it there first.
		const supplied = outside.find((m) => m.type === 'lot_use' && m.eventSupplyId);
		if (supplied) {
			const ev = await t
				.select({ name: events.name })
				.from(eventSupplies)
				.innerJoin(events, eq(events.id, eventSupplies.eventId))
				.where(eq(eventSupplies.id, supplied.eventSupplyId!))
				.get();
			throw new ValidationError({
				session: ev
					? `Remove it from ${ev.name}'s supplies first`
					: "Remove it from the event's supplies first"
			});
		}
		const extra = outside.find((m) => m.type === 'lot_use' && m.orderExtraId);
		if (extra) {
			const o = await t
				.select({ number: orders.number })
				.from(orderExtras)
				.innerJoin(orders, eq(orders.id, orderExtras.orderId))
				.where(eq(orderExtras.id, extra.orderExtraId!))
				.get();
			throw new ValidationError({
				session: o
					? `Move order #${o.number} back from Picked up first`
					: 'Move the order back from Picked up first'
			});
		}
		if (outside.some((m) => m.type === 'lot_use'))
			throw new ValidationError({ session: 'Void the session that used this first' });
		if (outside.length)
			throw new ValidationError({ session: 'Undo the return or toss of its lot first' });

		const lines = [...lineIds];
		const used = lines.length
			? await t
					.select()
					.from(stockMovements)
					.where(
						and(
							inArray(stockMovements.makeLineId, lines),
							inArray(stockMovements.type, ['make', 'lot_use']),
							isNull(stockMovements.voidedAt)
						)
					)
					.all()
			: [];
		// What it used goes back into its lots; not into one since returned or tossed.
		const madeSet = new Set(madeIds);
		const usedLots = [...new Set(used.flatMap((m) => (m.lotId ? [m.lotId] : [])))].filter(
			(lotId) => !madeSet.has(lotId)
		);
		if (
			usedLots.length &&
			(
				await t.select({ status: lots.status }).from(lots).where(inArray(lots.id, usedLots)).all()
			).some((l) => l.status === 'returned' || l.status === 'written_off')
		)
			throw new ValidationError({ session: 'Undo the return or toss of that lot first' });

		// A count on a made lot only corrected it; it goes with the lot.
		const own = onMade.filter((m) => m.type === 'lot_in' || m.type === 'lot_adjust');
		const rows = [...used, ...own];
		if (rows.length)
			await t
				.update(stockMovements)
				.set({ voidedAt: now, voidReason: why })
				.where(
					inArray(
						stockMovements.id,
						rows.map((m) => m.id)
					)
				)
				.run();
		if (madeIds.length) {
			await t
				.update(lots)
				.set({ voidedAt: now, voidReason: why })
				.where(inArray(lots.id, madeIds))
				.run();
			await t
				.update(lotMoves)
				.set({ voidedAt: now })
				.where(and(inArray(lotMoves.lotId, madeIds), isNull(lotMoves.voidedAt)))
				.run();
		}
		await t
			.update(makeSessions)
			.set({ voidedAt: now, voidReason: why })
			.where(inArray(makeSessions.id, group))
			.run();
		for (const lotId of usedLots) await recomputeLot(t, lotId);
		for (const itemId of new Set([...rows.map((m) => m.itemId), ...made.map((l) => l.itemId)]))
			await recomputeItem(t, itemId);
		if (session.orderId) await refreshOrderStatus(t, session.orderId, now);
	});
}

// ---- Owner reads ---------------------------------------------------------------------------

export type SessionLine = typeof makeSessionLines.$inferSelect;

export type SessionDetail = {
	id: string;
	recipeId: string;
	recipeName: string;
	parentSessionId: string | null;
	batches: number;
	startStageId: string | null;
	stopStageId: string | null;
	stopStageName: string | null;
	costCents: number;
	costIncomplete: boolean;
	occurredAt: number;
	createdAt: number;
	createdBy: string | null;
	voided: boolean;
	voidReason: string | null;
	lines: SessionLine[];
	/** The lots it stored, with their fixed unit cost. */
	lots: (LotView & { unitCostCents: number | null })[];
	/** Sessions made inside it (linked recipes), oldest first. */
	children: SessionDetail[];
};

async function detailOf(db: CoreDb, s: typeof makeSessions.$inferSelect): Promise<SessionDetail> {
	const lines = await db
		.select()
		.from(makeSessionLines)
		.where(eq(makeSessionLines.sessionId, s.id))
		.orderBy(makeSessionLines.position)
		.all();
	const stored = await mapSeq(
		await db
			.select({ id: lots.id, unitCostCents: lots.unitCostCents })
			.from(lots)
			.where(eq(lots.sessionId, s.id))
			.orderBy(lots.createdAt, lots.id)
			.all(),
		async (l) => ({ ...(await getLot(db, l.id))!, unitCostCents: l.unitCostCents })
	);
	const children = await mapSeq(
		await db
			.select()
			.from(makeSessions)
			.where(eq(makeSessions.parentSessionId, s.id))
			.orderBy(makeSessions.createdAt, makeSessions.id)
			.all(),
		async (c) => await detailOf(db, c)
	);
	return {
		id: s.id,
		recipeId: s.recipeId,
		recipeName: s.recipeName,
		parentSessionId: s.parentSessionId,
		batches: s.batches,
		startStageId: s.startStageId,
		stopStageId: s.stopStageId,
		stopStageName: s.stopStageName,
		costCents: s.costCents,
		costIncomplete: s.costIncomplete,
		occurredAt: s.occurredAt,
		createdAt: s.createdAt,
		createdBy: s.createdBy,
		voided: s.voidedAt !== null,
		voidReason: s.voidReason,
		lines,
		lots: stored,
		children
	};
}

export async function getSession(db: CoreDb, id: string): Promise<SessionDetail | null> {
	const s = await db.select().from(makeSessions).where(eq(makeSessions.id, id)).get();
	return s ? await detailOf(db, s) : null;
}

/** Top-level sessions, newest first, each with the sessions made inside it. Voided ones too. */
export async function listSessions(
	db: CoreDb,
	opts: { limit?: number } = {}
): Promise<SessionDetail[]> {
	const limit = opts.limit ?? 50;
	return await mapSeq(
		await db
			.select()
			.from(makeSessions)
			.where(isNull(makeSessions.parentSessionId))
			.orderBy(desc(makeSessions.occurredAt), desc(makeSessions.createdAt))
			.limit(limit)
			.all(),
		async (s) => await detailOf(db, s)
	);
}
