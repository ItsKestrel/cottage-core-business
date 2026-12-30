import { and, asc, desc, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	items,
	lotMoves,
	lots,
	makeSessionLines,
	makeSessions,
	stockMovements,
	writeOffs
} from '../db/schema';
import { ValidationError } from '../errors';
import { recomputeItem, recordDerivedMovement } from '../inventory/ledger';
import { lotAmountText } from '../../lot-amount';
import { UNITS, type Dimension } from '../../units';
import { notBeforeDay } from './dates';
import { clock, currentScope, newId, replaying } from '../action-scope';

export type LotLocation = 'pantry' | 'fridge' | 'freezer';
export type LotStatus = 'open' | 'closed' | 'returned' | 'written_off';

/** A lot as the Make and Inventory screens show it. Carries no costs (field privacy). */
export type LotView = {
	id: string;
	itemId: string;
	itemName: string;
	recipeId: string | null;
	location: LotLocation;
	madeBase: number;
	remainingBase: number;
	basePerBatch: number;
	unitLabel: string;
	amountText: string;
	kit: boolean;
	status: LotStatus;
	occurredAt: number;
	sessionId: string | null;
	createdBy: string | null;
	voided: boolean;
};

export type LotEvent = {
	id: string;
	kind: 'made' | 'move' | 'use' | 'adjust' | 'out' | 'return' | 'back';
	occurredAt: number;
	createdAt: number;
	/** Change in the lot's amount; null for a move. */
	qtyBase: number | null;
	fromLocation: LotLocation | null;
	toLocation: LotLocation | null;
	makeLineId: string | null;
	packLineId: string | null;
	voided: boolean;
};

const EPSILON = 1e-9;
const LOCATIONS: LotLocation[] = ['pantry', 'fridge', 'freezer'];
const DATE_MESSAGE = "Can't be before the day it was made";
const GONE = 'This lot is no longer available';
const LOT_TYPES = ['lot_in', 'lot_use', 'lot_adjust', 'lot_out', 'lot_return'] as const;

export { lotAmountText };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type LotRow = typeof lots.$inferSelect;

async function lotRow(db: CoreDb, id: string): Promise<LotRow> {
	const row = await db.select().from(lots).where(eq(lots.id, id)).get();
	if (!row) throw new ValidationError({ lot: 'Lot not found' });
	return row;
}

/** A lot still open for use, move, count, toss or return. */
async function openLot(db: CoreDb, id: string): Promise<LotRow> {
	const row = await lotRow(db, id);
	if (row.voidedAt !== null || row.status !== 'open') throw new ValidationError({ lot: GONE });
	return row;
}

/** A lot that was made, whatever became of it. */
async function liveLot(db: CoreDb, id: string): Promise<LotRow> {
	const row = await lotRow(db, id);
	if (row.voidedAt !== null) throw new ValidationError({ lot: GONE });
	return row;
}

/** An open lot that holds what it says: one below zero has to be counted first. */
async function countedLot(db: CoreDb, id: string): Promise<LotRow> {
	const row = await openLot(db, id);
	if (row.remainingBase < 0) throw new ValidationError({ lot: 'Count this lot first' });
	return row;
}

function toView(row: LotRow, recipeId: string | null): LotView {
	return {
		id: row.id,
		itemId: row.itemId,
		itemName: row.itemName,
		recipeId,
		location: row.location,
		madeBase: row.madeBase,
		remainingBase: row.remainingBase,
		basePerBatch: row.basePerBatch,
		unitLabel: row.unitLabel,
		amountText: lotAmountText(row.remainingBase, row.unitLabel),
		kit: row.kit,
		status: row.status,
		occurredAt: row.occurredAt,
		sessionId: row.sessionId,
		createdBy: row.createdBy,
		voided: row.voidedAt !== null
	};
}

function viewQuery(db: CoreDb) {
	return db
		.select({ lot: lots, recipeId: makeSessions.recipeId })
		.from(lots)
		.leftJoin(makeSessions, eq(makeSessions.id, lots.sessionId));
}

export async function getLot(db: CoreDb, id: string): Promise<LotView | null> {
	const r = await viewQuery(db).where(eq(lots.id, id)).get();
	return r ? toView(r.lot, r.recipeId) : null;
}

/**
 * Open lots, oldest first (the order they should be used in). One below zero has nothing to use, so
 * it's left out unless asked for with `short`.
 */
export async function openLots(
	db: CoreDb,
	opts: { itemIds?: string[]; short?: boolean } = {}
): Promise<LotView[]> {
	if (opts.itemIds && opts.itemIds.length === 0) return [];
	const live = and(
		eq(lots.status, 'open'),
		isNull(lots.voidedAt),
		opts.short ? undefined : gte(lots.remainingBase, 0)
	);
	return (
		await viewQuery(db)
			.where(opts.itemIds ? and(live, inArray(lots.itemId, opts.itemIds)) : live)
			.orderBy(asc(lots.occurredAt), asc(lots.createdAt), asc(lots.id))
			.all()
	).map((r) => toView(r.lot, r.recipeId));
}

/**
 * Re-derives what's left from the lot's live lot_* rows. A count is what was left at its time, so
 * its difference follows from the rows dated before it, whenever they were entered. An open lot
 * closes at 0 and a closed one re-opens above it; a returned or written-off lot keeps its status.
 * One that work entered late took below zero is open and its item asks for a count.
 */
export async function recomputeLot(db: CoreDb, lotId: string): Promise<void> {
	const row = await lotRow(db, lotId);
	const moves = await db
		.select({
			id: stockMovements.id,
			qty: stockMovements.qtyBase,
			at: stockMovements.occurredAt,
			counted: stockMovements.lotCountedBase
		})
		.from(stockMovements)
		.where(
			and(
				eq(stockMovements.lotId, lotId),
				isNull(stockMovements.voidedAt),
				inArray(stockMovements.type, [...LOT_TYPES])
			)
		)
		.orderBy(asc(stockMovements.occurredAt), asc(stockMovements.createdAt), asc(stockMovements.id))
		.all();
	let sum = 0;
	let moved = false;
	for (const m of moves) {
		if (m.counted !== null && Math.abs(m.counted - sum - m.qty) > EPSILON) {
			m.qty = m.counted - sum;
			moved = true;
			await db
				.update(stockMovements)
				.set({ qtyBase: m.qty })
				.where(eq(stockMovements.id, m.id))
				.run();
		}
		sum += m.qty;
	}
	if (moved) await recomputeItem(db, row.itemId);
	const remainingBase = Math.abs(sum) <= EPSILON ? 0 : sum;
	let status = row.status;
	let closedAt = row.closedAt;
	if (remainingBase < -EPSILON) {
		status = 'open';
		closedAt = null;
		if (row.remainingBase >= -EPSILON)
			await db.update(items).set({ needsCountAt: clock() }).where(eq(items.id, row.itemId)).run();
	} else if (remainingBase <= EPSILON && status === 'open') {
		status = 'closed';
		closedAt = moves.length ? Math.max(...moves.map((m) => m.at)) : (row.closedAt ?? clock());
	} else if (remainingBase > EPSILON && status !== 'open') {
		// Stock came back to a used-up, tossed or returned lot: it holds that stock, so it is open.
		status = 'open';
		closedAt = null;
	}
	// Empty again while its toss or return still stands: it is written off or returned again, so
	// its Undo still works.
	if (remainingBase === 0 && (status === 'open' || status === 'closed')) {
		const tossed = await db
			.select({ at: writeOffs.occurredAt })
			.from(writeOffs)
			.where(and(eq(writeOffs.lotId, lotId), isNull(writeOffs.voidedAt)))
			.get();
		const returned = tossed
			? undefined
			: await db
					.select({ at: stockMovements.occurredAt })
					.from(stockMovements)
					.where(
						and(
							eq(stockMovements.lotId, lotId),
							eq(stockMovements.type, 'kit_return'),
							isNull(stockMovements.voidedAt)
						)
					)
					.get();
		if (tossed) [status, closedAt] = ['written_off', tossed.at];
		else if (returned) [status, closedAt] = ['returned', returned.at];
	}
	await db.update(lots).set({ remainingBase, status, closedAt }).where(eq(lots.id, lotId)).run();
}

/** Why a made item with no amount per batch can't take a starting lot, and what to do. */
export const NO_BATCH_SIZE = 'Set how much one batch makes on its recipe stage first';

/** The singular unit a made item's lots are counted in: batch, its count label, g or ml. */
export function lotUnitLabel(dimension: Dimension, countLabel: string | null): string {
	if (dimension === 'batch') return UNITS.batch.label;
	if (dimension === 'count') return countLabel ?? UNITS.each.label;
	return dimension === 'mass' ? UNITS.g.label : UNITS.ml.label;
}

/** Stores a made item's output as a new lot. Runs inside the caller's transaction. */
export async function createLot(
	t: CoreDb,
	input: {
		itemId: string;
		sessionId: string | null;
		madeBase: number;
		basePerBatch: number;
		unitLabel: string;
		unitCostCents: number | null;
		location: LotLocation;
		kit: boolean;
		occurredAt: number;
		userId: string | null;
		/** The order it was made for, if any. */
		orderId?: string | null;
	}
): Promise<string> {
	if (!(isNum(input.madeBase) && input.madeBase > 0))
		throw new ValidationError({ qty: 'Enter how much was made' });
	if (!(isNum(input.basePerBatch) && input.basePerBatch > 0))
		throw new ValidationError({ qty: 'A lot needs how much one batch makes' });
	if (!LOCATIONS.includes(input.location))
		throw new ValidationError({ location: 'Choose pantry, fridge or freezer' });
	const item = await t
		.select({ name: items.name, noCost: items.noCost })
		.from(items)
		.where(eq(items.id, input.itemId))
		.get();
	if (!item) throw new ValidationError({ item: 'Item not found' });
	// A No cost made item's lots cost 0, whatever went into them.
	const unitCostCents = item.noCost ? 0 : input.unitCostCents;
	const id = newId('lot');
	await t
		.insert(lots)
		.values({
			id,
			itemId: input.itemId,
			sessionId: input.sessionId,
			orderId: input.orderId ?? null,
			itemName: item.name,
			location: input.location,
			madeBase: input.madeBase,
			remainingBase: input.madeBase,
			basePerBatch: input.basePerBatch,
			unitLabel: input.unitLabel,
			unitCostCents,
			kit: input.kit,
			occurredAt: input.occurredAt,
			createdAt: clock(),
			createdBy: input.userId
		})
		.run();
	await recordDerivedMovement(t, {
		itemId: input.itemId,
		type: 'lot_in',
		qtyBase: input.madeBase,
		unitCostCents,
		occurredAt: input.occurredAt,
		createdBy: input.userId,
		lotId: id
	});
	await recomputeLot(t, id);
	await recomputeItem(t, input.itemId);
	return id;
}

/**
 * Stock of a made item that was made before the app: an ordinary open lot with no make session.
 * `costCents` is for the whole amount; null means unknown.
 */
export async function addStartingLot(
	db: CoreDb,
	input: {
		itemId: string;
		amountBase: number;
		location: LotLocation;
		occurredAt: number;
		costCents: number | null;
		userId: string | null;
	}
): Promise<string> {
	return await withTransaction(db, async (t) => {
		const item = await t.select().from(items).where(eq(items.id, input.itemId)).get();
		if (!item) throw new ValidationError({ item: 'Item not found' });
		if (item.kind !== 'made')
			throw new ValidationError({ qty: 'Only made items take a starting lot' });
		if (!(item.basePerBatch && item.basePerBatch > 0))
			throw new ValidationError({ qty: NO_BATCH_SIZE });
		return await createLot(t, {
			itemId: item.id,
			sessionId: null,
			madeBase: input.amountBase,
			basePerBatch: item.basePerBatch ?? 0,
			unitLabel: lotUnitLabel(item.dimension, item.countLabel),
			unitCostCents: input.costCents === null ? null : input.costCents / input.amountBase,
			location: input.location,
			kit: false,
			occurredAt: input.occurredAt,
			userId: input.userId
		});
	});
}

/** Takes some or all of a lot, at its unit cost. Runs inside the caller's transaction. */
export async function useLot(
	t: CoreDb,
	input: {
		lotId: string;
		qtyBase: number;
		occurredAt: number;
		userId: string | null;
		makeLineId?: string | null;
		packLineId?: string | null;
		/** A picked-up custom order line. */
		orderLineId?: string | null;
		/** An event's supply line or an order's free extra. */
		eventSupplyId?: string | null;
		orderExtraId?: string | null;
		note?: string | null;
	}
): Promise<void> {
	if (!(isNum(input.qtyBase) && input.qtyBase > 0))
		throw new ValidationError({ qty: 'Enter how much you used' });
	const replay = replaying();
	const row = replay ? await liveLot(t, input.lotId) : await openLot(t, input.lotId);
	const left = Math.max(0, row.remainingBase);
	const over = input.qtyBase - left;
	if (over > EPSILON && !replay)
		throw new ValidationError({
			lot: `Only ${lotAmountText(left, row.unitLabel)} left in this lot`
		});
	if (over > EPSILON)
		currentScope()?.short.push({
			itemId: row.itemId,
			name: row.itemName,
			byText: lotAmountText(over, row.unitLabel)
		});
	const at = await notBeforeDay(t, row.occurredAt, input.occurredAt, DATE_MESSAGE);
	await recordDerivedMovement(t, {
		itemId: row.itemId,
		type: 'lot_use',
		qtyBase: -(replay ? input.qtyBase : Math.min(input.qtyBase, left)),
		unitCostCents: row.unitCostCents,
		occurredAt: at,
		createdBy: input.userId,
		note: input.note ?? null,
		makeLineId: input.makeLineId ?? null,
		packLineId: input.packLineId ?? null,
		orderLineId: input.orderLineId ?? null,
		eventSupplyId: input.eventSupplyId ?? null,
		orderExtraId: input.orderExtraId ?? null,
		lotId: row.id
	});
	await recomputeLot(t, row.id);
}

export async function moveLot(
	db: CoreDb,
	id: string,
	input: { to: LotLocation; occurredAt: number; userId: string | null }
): Promise<void> {
	if (!LOCATIONS.includes(input.to))
		throw new ValidationError({ location: 'Choose pantry, fridge or freezer' });
	await withTransaction(db, async (t) => {
		const row = await openLot(t, id);
		const at = await notBeforeDay(t, row.occurredAt, input.occurredAt, DATE_MESSAGE);
		if (row.location === input.to) return;
		await t
			.insert(lotMoves)
			.values({
				id: newId('lot-move'),
				lotId: id,
				fromLocation: row.location,
				toLocation: input.to,
				occurredAt: at,
				createdAt: clock(),
				createdBy: input.userId
			})
			.run();
		await t.update(lots).set({ location: input.to }).where(eq(lots.id, id)).run();
	});
}

/** Corrects what was left in a lot at a time. A count of 0 closes it, unless more came since. */
export async function countLot(
	db: CoreDb,
	id: string,
	input: { remainingBase: number; occurredAt: number; userId: string | null }
): Promise<void> {
	if (!(isNum(input.remainingBase) && input.remainingBase >= 0))
		throw new ValidationError({ qty: 'Enter how much is left' });
	await withTransaction(db, async (t) => {
		// Counted on another device before it was closed here: what came later still holds.
		const row = replaying() ? await liveLot(t, id) : await openLot(t, id);
		const at = await notBeforeDay(t, row.occurredAt, input.occurredAt, DATE_MESSAGE);
		await recordDerivedMovement(t, {
			itemId: row.itemId,
			type: 'lot_adjust',
			// Worked out from the amount counted, below.
			qtyBase: 0,
			lotCountedBase: input.remainingBase,
			unitCostCents: row.unitCostCents,
			occurredAt: at,
			createdBy: input.userId,
			lotId: id
		});
		await recomputeLot(t, id);
		const below = await t
			.select({ id: lots.id })
			.from(lots)
			.where(
				and(eq(lots.itemId, row.itemId), isNull(lots.voidedAt), lt(lots.remainingBase, -EPSILON))
			)
			.get();
		if (!below)
			await t.update(items).set({ needsCountAt: null }).where(eq(items.id, row.itemId)).run();
	});
}

/** Writes out what's left of the lot and marks it closed by a return or write-off. */
async function closeOut(t: CoreDb, row: LotRow, at: number, userId: string | null): Promise<void> {
	if (row.remainingBase > EPSILON)
		await recordDerivedMovement(t, {
			itemId: row.itemId,
			type: 'lot_out',
			qtyBase: -row.remainingBase,
			unitCostCents: row.unitCostCents,
			occurredAt: at,
			createdBy: userId,
			lotId: row.id
		});
}

/** Toss or give away what's left, as a write-off at cost. */
export async function writeOffLot(
	db: CoreDb,
	id: string,
	input: {
		kind: 'tossed' | 'given_away';
		reason: string;
		occurredAt: number;
		userId: string | null;
	}
): Promise<void> {
	if (input.kind !== 'tossed' && input.kind !== 'given_away')
		throw new ValidationError({ kind: 'Choose toss or give away' });
	const reason = input.reason?.trim();
	if (!reason) throw new ValidationError({ reason: 'Give a reason' });
	await withTransaction(db, async (t) => {
		const row = await countedLot(t, id);
		const at = await notBeforeDay(t, row.occurredAt, input.occurredAt, DATE_MESSAGE);
		const qty = row.remainingBase;
		await closeOut(t, row, at, input.userId);
		await t
			.insert(writeOffs)
			.values({
				id: newId('lot-write-off'),
				kind: input.kind,
				subject: 'lot',
				lotId: id,
				qty,
				costCents: qty * (row.unitCostCents ?? 0),
				retailCents: null,
				reason,
				occurredAt: at,
				createdAt: clock(),
				createdBy: input.userId
			})
			.run();
		await t.update(lots).set({ status: 'written_off', closedAt: at }).where(eq(lots.id, id)).run();
		await recomputeLot(t, id);
	});
}

/** Puts a kit's measured-out ingredients back in stock, in proportion to what's left. */
export async function returnKitLot(
	db: CoreDb,
	id: string,
	input: { occurredAt: number; userId: string | null }
): Promise<void> {
	await withTransaction(db, async (t) => {
		const row = await countedLot(t, id);
		if (!row.kit) throw new ValidationError({ lot: 'Only a prep kit can be returned' });
		if (!row.sessionId) throw new ValidationError({ lot: 'This kit has no prep record to return' });
		const at = await notBeforeDay(t, row.occurredAt, input.occurredAt, DATE_MESSAGE);
		const sessionId = row.sessionId;
		// Separate kit sets share one session: each returns its part of the session's lines.
		const setMade = (
			await t
				.select({ madeBase: lots.madeBase })
				.from(lots)
				.where(
					and(eq(lots.sessionId, sessionId), eq(lots.itemId, row.itemId), isNull(lots.voidedAt))
				)
				.all()
		).reduce((s, l) => s + l.madeBase, 0);
		const share = setMade > 0 ? row.remainingBase / setMade : 0;
		const session = await t
			.select({ stopStageId: makeSessions.stopStageId })
			.from(makeSessions)
			.where(eq(makeSessions.id, sessionId))
			.get();
		if (!session) throw new ValidationError({ lot: 'This kit has no prep record to return' });
		const lines = (
			await t
				.select()
				.from(makeSessionLines)
				.where(
					and(eq(makeSessionLines.sessionId, sessionId), eq(makeSessionLines.kind, 'ingredient'))
				)
				.all()
		).filter((l) => session.stopStageId === null || l.stageId === session.stopStageId);
		for (const l of lines) {
			if (!l.itemId || l.qtyBase === null) continue;
			const qtyBase = l.qtyBase * share;
			if (qtyBase <= EPSILON) continue;
			await recordDerivedMovement(t, {
				itemId: l.itemId,
				type: 'kit_return',
				qtyBase,
				unitCostCents: l.unitCostCents,
				occurredAt: at,
				createdBy: input.userId,
				makeLineId: l.id,
				lotId: id
			});
		}
		await closeOut(t, row, at, input.userId);
		await t.update(lots).set({ status: 'returned', closedAt: at }).where(eq(lots.id, id)).run();
		await recomputeLot(t, id);
	});
}

/** Undoes a mis-tapped Return, Toss or Give away: voids its rows and re-opens the lot. */
export async function undoLotClose(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<void> {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for undoing' });
	await withTransaction(db, async (t) => {
		const row = await lotRow(t, id);
		if (row.voidedAt !== null || (row.status !== 'returned' && row.status !== 'written_off'))
			throw new ValidationError({ lot: 'Only a returned or tossed lot can be undone' });
		const closing = and(
			eq(stockMovements.lotId, id),
			isNull(stockMovements.voidedAt),
			inArray(stockMovements.type, ['lot_out', 'kit_return'])
		);
		const touched = t.select({ itemId: stockMovements.itemId }).from(stockMovements).where(closing);
		const itemIds = [...new Set((await touched.all()).map((r) => r.itemId))];
		await t
			.update(stockMovements)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(closing)
			.run();
		await t
			.update(writeOffs)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(and(eq(writeOffs.lotId, id), isNull(writeOffs.voidedAt)))
			.run();
		await t.update(lots).set({ status: 'open', closedAt: null }).where(eq(lots.id, id)).run();
		await recomputeLot(t, id);
		for (const itemId of itemIds) await recomputeItem(t, itemId);
	});
}

/** What happened to a lot, oldest first: made, moves, uses, counts and closing rows. */
export async function lotHistory(db: CoreDb, id: string): Promise<LotEvent[]> {
	const kindOf = {
		lot_in: 'made',
		lot_use: 'use',
		lot_adjust: 'adjust',
		lot_out: 'out',
		kit_return: 'return',
		lot_return: 'back'
	} as const;
	const rows = await db
		.select()
		.from(stockMovements)
		.where(
			and(eq(stockMovements.lotId, id), inArray(stockMovements.type, [...LOT_TYPES, 'kit_return']))
		)
		.all();
	const events: LotEvent[] = rows.map((r) => ({
		id: r.id,
		kind: kindOf[r.type as keyof typeof kindOf],
		occurredAt: r.occurredAt,
		createdAt: r.createdAt,
		qtyBase: r.qtyBase,
		fromLocation: null,
		toLocation: null,
		makeLineId: r.makeLineId,
		packLineId: r.packLineId,
		voided: r.voidedAt !== null
	}));
	for (const m of await db.select().from(lotMoves).where(eq(lotMoves.lotId, id)).all())
		events.push({
			id: m.id,
			kind: 'move',
			occurredAt: m.occurredAt,
			createdAt: m.createdAt,
			qtyBase: null,
			fromLocation: m.fromLocation,
			toLocation: m.toLocation,
			makeLineId: null,
			packLineId: null,
			voided: m.voidedAt !== null
		});
	return events.sort((a, b) => a.occurredAt - b.occurredAt || a.createdAt - b.createdAt);
}

/** An item's returned or tossed lots, newest first: the ones a mis-tap can still be undone on. */
export async function closedLots(db: CoreDb, itemId: string): Promise<LotView[]> {
	return (
		await viewQuery(db)
			.where(
				and(
					eq(lots.itemId, itemId),
					inArray(lots.status, ['returned', 'written_off']),
					isNull(lots.voidedAt)
				)
			)
			.orderBy(desc(lots.closedAt), desc(lots.createdAt))
			.all()
	).map((r) => toView(r.lot, r.recipeId));
}
