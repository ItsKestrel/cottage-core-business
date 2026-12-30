import { and, desc, eq, inArray, isNull, lte, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	itemMeasureChanges,
	items,
	lots,
	makeSessionLines,
	packLines,
	settings,
	stockMovements
} from '../db/schema';
import { ValidationError } from '../errors';
import { cascadeCosts, type CascadeResult } from '../kitchen/cascade';
import type { Dimension } from '../../units';
import { clock, newId } from '../action-scope';

export type MovementType =
	| 'opening'
	| 'adjustment'
	| 'cost_override'
	| 'purchase'
	| 'make'
	| 'lot_in'
	| 'lot_use'
	| 'lot_adjust'
	| 'lot_out'
	| 'kit_return'
	| 'pack'
	| 'take_out'
	| 'came_back'
	| 'lot_return';

/** Only these rows feed the average cost; use, return and pack deductions never do. */
export const COST_BASIS_TYPES: MovementType[] = ['opening', 'purchase', 'cost_override', 'lot_in'];

export type LedgerEntry = {
	id: string;
	type: MovementType;
	/** Change in on hand; for a count, the difference at the time it was entered (display only). */
	qtyBase: number;
	unitCostCents: number | null;
	/** Set on count rows: on hand is this amount at this point in the ledger. */
	countedBase: number | null;
	/** Set on purchase rows: the expense line that bought this stock. */
	expenseLineId: string | null;
	/** Set on make rows: the session line they came from. */
	makeLineId: string | null;
	/** Set on pack rows: the pack line they came from. */
	packLineId: string | null;
	/** Set on lot rows: the lot they belong to. */
	lotId: string | null;
	occurredAt: number;
	createdAt: number;
};

export type StockState = {
	onHandBase: number;
	avgCostCentsPerBase: number;
	/** Purchases used for the average, newest first. */
	costBasis: LedgerEntry[];
};

export type Movement = LedgerEntry & {
	itemId: string;
	note: string | null;
	createdBy: string | null;
	voided: boolean;
	voidReason: string | null;
};

/** A movement that fed the average cost, with the sessions and packs it re-costed. */
export type CostedMovement = Movement & { cascade: CascadeResult };

const EPSILON = 1e-9;
const NO_CHANGE: CascadeResult = Object.freeze({ sessions: 0, packs: 0, sales: 0, orders: 0 });

function compareEntries(a: LedgerEntry, b: LedgerEntry): number {
	return (
		a.occurredAt - b.occurredAt ||
		a.createdAt - b.createdAt ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

/**
 * Pure: replays entries in date order and derives on-hand and average cost. Cost-basis entries
 * dated before `basisFrom` (an unconverted measure change) are in an older unit and are skipped;
 * on hand needs no cut, since that change wrote a count of 0.
 */
export function replayLedger(
	entries: LedgerEntry[],
	window: number,
	basisFrom?: number
): StockState {
	const sorted = [...entries].sort(compareEntries);
	let onHandBase = 0;
	const purchases: LedgerEntry[] = [];
	for (const e of sorted) {
		// Counts are absolute: a count row sets on hand, so earlier edits don't shift it.
		if (e.countedBase !== null) {
			onHandBase = e.countedBase;
			continue;
		}
		onHandBase += e.qtyBase;
		if (!COST_BASIS_TYPES.includes(e.type)) continue;
		if (basisFrom !== undefined && e.occurredAt < basisFrom) continue;
		if (e.type === 'cost_override' || (e.qtyBase > 0 && e.unitCostCents !== null)) {
			purchases.push(e);
		}
	}
	const basis = window > 0 ? purchases.slice(-window) : [];
	const avgCostCentsPerBase = basis.length
		? basis.reduce((sum, e) => sum + (e.unitCostCents ?? 0), 0) / basis.length
		: 0;
	return { onHandBase, avgCostCentsPerBase, costBasis: basis.reverse() };
}

export async function effectiveWindow(db: CoreDb, itemId: string): Promise<number> {
	const item = await db
		.select({ costWindow: items.costWindow })
		.from(items)
		.where(eq(items.id, itemId))
		.get();
	if (item?.costWindow != null) return item.costWindow;
	const s = await db.select({ costWindow: settings.costWindow }).from(settings).get();
	return s?.costWindow ?? 3;
}

type Row = typeof stockMovements.$inferSelect;

function toEntry(r: Row): LedgerEntry {
	return {
		id: r.id,
		type: r.type,
		qtyBase: r.qtyBase,
		unitCostCents: r.unitCostCents,
		countedBase: r.countedBase,
		expenseLineId: r.expenseLineId,
		makeLineId: r.makeLineId,
		packLineId: r.packLineId,
		lotId: r.lotId,
		occurredAt: r.occurredAt,
		createdAt: r.createdAt
	};
}

function toMovement(r: Row): Movement {
	return {
		...toEntry(r),
		itemId: r.itemId,
		note: r.note,
		createdBy: r.createdBy,
		voided: r.voidedAt !== null,
		voidReason: r.voidReason
	};
}

/**
 * The item's live rows as ledger entries. A made item's lot_in costs are restated per its current
 * base unit: each lot keeps the unit it was made in, so its cost goes through cents per batch
 * (the lot's base per batch) and back down by the item's base per batch today.
 */
async function liveEntries(db: CoreDb, itemId: string): Promise<LedgerEntry[]> {
	const rows = (
		await db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt)))
			.all()
	).map(toEntry);
	const item = await db
		.select({ kind: items.kind, basePerBatch: items.basePerBatch })
		.from(items)
		.where(eq(items.id, itemId))
		.get();
	// No batch factor (yet): there's no common unit to restate through, so keep costs as recorded.
	if (item?.kind !== 'made' || !item.basePerBatch || item.basePerBatch <= 0) return rows;
	const lotIds = rows.flatMap((r) => (r.type === 'lot_in' && r.lotId ? [r.lotId] : []));
	if (lotIds.length === 0) return rows;
	const perBatch = new Map(
		(
			await db
				.select({ id: lots.id, basePerBatch: lots.basePerBatch })
				.from(lots)
				.where(inArray(lots.id, lotIds))
				.all()
		).map((l) => [l.id, l.basePerBatch])
	);
	const itemPerBatch = item.basePerBatch;
	return rows.map((r) => {
		const lotPerBatch = r.type === 'lot_in' && r.lotId ? perBatch.get(r.lotId) : undefined;
		if (r.unitCostCents === null || !lotPerBatch || lotPerBatch === itemPerBatch) return r;
		return { ...r, unitCostCents: (r.unitCostCents * lotPerBatch) / itemPerBatch };
	});
}

/**
 * The item's latest measure change that didn't convert its amounts (at or before `at`, when
 * given). Rows dated before it are in the old unit.
 */
export async function latestUnconvertedChange(
	db: CoreDb,
	itemId: string,
	at?: number
): Promise<{ at: number; toDimension: Dimension } | null> {
	const conds = [eq(itemMeasureChanges.itemId, itemId), isNull(itemMeasureChanges.factor)];
	if (at !== undefined) conds.push(lte(itemMeasureChanges.at, at));
	return (
		(await db
			.select({ at: itemMeasureChanges.at, toDimension: itemMeasureChanges.toDimension })
			.from(itemMeasureChanges)
			.where(and(...conds))
			.orderBy(desc(itemMeasureChanges.at))
			.limit(1)
			.get()) ?? null
	);
}

const DIMENSION_WORDS: Record<Dimension, string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count',
	batch: 'batch'
};

/** A date as measure messages give it, "Nov 20, 2026", in the business's time zone. */
export async function measureDateText(db: CoreDb, at: number): Promise<string> {
	const timeZone = (await db.select({ tz: settings.timezone }).from(settings).get())?.tz ?? 'UTC';
	return new Intl.DateTimeFormat('en-US', {
		timeZone,
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	}).format(new Date(at));
}

/** "Milk was switched to weight on Nov 20, 2026", for a row dated before that change; else null. */
export async function switchedBefore(
	db: CoreDb,
	itemId: string,
	occurredAt: number
): Promise<string | null> {
	const change = await latestUnconvertedChange(db, itemId);
	if (!change || occurredAt >= change.at) return null;
	const name = (await db.select({ name: items.name }).from(items).where(eq(items.id, itemId)).get())
		?.name;
	return `${name} was switched to ${DIMENSION_WORDS[change.toDimension]} on ${await measureDateText(db, change.at)}`;
}

/** A row dated before an unconverted measure change would mix units, so it's refused. */
export async function assertAfterMeasureChange(
	db: CoreDb,
	itemId: string,
	occurredAt: number
): Promise<void> {
	const switched = await switchedBefore(db, itemId, occurredAt);
	if (switched) throw new ValidationError({ occurredAt: `${switched}. Use a later date.` });
}

/** Replays the item's live ledger without writing anything. */
export async function costState(db: CoreDb, itemId: string): Promise<StockState> {
	return replayLedger(
		await liveEntries(db, itemId),
		await effectiveWindow(db, itemId),
		(await latestUnconvertedChange(db, itemId))?.at
	);
}

/** Whether the item is set to No cost: it costs $0 everywhere, and $0 is a known cost. */
export async function isNoCost(db: CoreDb, itemId: string): Promise<boolean> {
	return (
		(await db.select({ noCost: items.noCost }).from(items).where(eq(items.id, itemId)).get())
			?.noCost ?? false
	);
}

/** Whether a line of this item at this unit cost has a cost: above 0, or a No cost item. */
export async function costKnown(
	db: CoreDb,
	itemId: string,
	unitCostCents: number | null
): Promise<boolean> {
	return (unitCostCents ?? 0) > 0 || (await isNoCost(db, itemId));
}

/** The item's average cost as it stood at a date, from its live rows up to then. */
export async function avgCostAt(db: CoreDb, itemId: string, at: number): Promise<number> {
	if (await isNoCost(db, itemId)) return 0;
	const rows = (await liveEntries(db, itemId)).filter((r) => r.occurredAt <= at);
	return replayLedger(
		rows,
		await effectiveWindow(db, itemId),
		(await latestUnconvertedChange(db, itemId, at))?.at
	).avgCostCentsPerBase;
}

export async function recomputeItem(db: CoreDb, itemId: string): Promise<StockState> {
	const state = await costState(db, itemId);
	// A No cost item keeps its purchases in the ledger but stores no average from them.
	const avg = (await isNoCost(db, itemId)) ? 0 : state.avgCostCentsPerBase;
	await db
		.update(items)
		.set({ onHandBase: state.onHandBase, avgCostCentsPerBase: avg })
		.where(eq(items.id, itemId))
		.run();
	return { ...state, avgCostCentsPerBase: avg };
}

export async function recomputeAll(db: CoreDb): Promise<void> {
	await withTransaction(db, async (tx) => {
		for (const { id } of await tx.select({ id: items.id }).from(items).all()) {
			await recomputeItem(tx, id);
		}
	});
}

async function requireItem(db: CoreDb, itemId: string): Promise<void> {
	const found = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).get();
	if (!found) throw new ValidationError({ item: 'Item not found' });
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

async function insertMovement(
	db: CoreDb,
	row: {
		itemId: string;
		type: MovementType;
		qtyBase: number;
		unitCostCents: number | null;
		countedBase?: number | null;
		lotCountedBase?: number | null;
		occurredAt: number;
		createdBy: string | null;
		note?: string | null;
		expenseLineId?: string | null;
		makeLineId?: string | null;
		packLineId?: string | null;
		lotId?: string | null;
		orderLineId?: string | null;
		eventSupplyId?: string | null;
		orderExtraId?: string | null;
	}
): Promise<Movement> {
	const id = newId('stock-movement');
	// Strictly after the item's newest row, so same-millisecond writes keep insertion order.
	const latest = (
		await db
			.select({ v: max(stockMovements.createdAt) })
			.from(stockMovements)
			.where(eq(stockMovements.itemId, row.itemId))
			.get()
	)?.v;
	const createdAt = Math.max(clock(), (latest ?? -Infinity) + 1);
	await db
		.insert(stockMovements)
		.values({ id, ...row, note: row.note?.trim() || null, createdAt })
		.run();
	await recomputeItem(db, row.itemId);
	return toMovement(
		(await db.select().from(stockMovements).where(eq(stockMovements.id, id)).get())!
	);
}

/** Inserts a purchase-like row and re-costs the sessions and packs dated on or after it. */
async function withCascade(
	db: CoreDb,
	row: Parameters<typeof insertMovement>[1]
): Promise<CostedMovement> {
	const m = await insertMovement(db, row);
	return { ...m, cascade: await cascadeCosts(db, [m.itemId], m.occurredAt) };
}

const DERIVED_SIGNS = {
	make: 'negative',
	lot_in: 'positive',
	lot_use: 'negative',
	lot_adjust: 'nonzero',
	lot_out: 'negative',
	kit_return: 'positive',
	pack: 'negative',
	take_out: 'negative',
	came_back: 'positive',
	lot_return: 'positive'
} as const;

const SIGN_MESSAGE = {
	negative: 'must take stock out',
	positive: 'must put stock back',
	nonzero: 'must change stock'
} as const;

/** Stock rows written by Make sessions, lots, packs and supplies. Only lot_in rows feed the cost basis. */
export async function recordDerivedMovement(
	db: CoreDb,
	row: {
		itemId: string;
		type: keyof typeof DERIVED_SIGNS;
		qtyBase: number;
		unitCostCents: number | null;
		occurredAt: number;
		createdBy: string | null;
		note?: string | null;
		makeLineId?: string | null;
		packLineId?: string | null;
		lotId?: string | null;
		/** On a lot's count: what was left. Such a row may change nothing. */
		lotCountedBase?: number | null;
		orderLineId?: string | null;
		eventSupplyId?: string | null;
		orderExtraId?: string | null;
	}
): Promise<Movement> {
	const rule = DERIVED_SIGNS[row.type];
	if (!rule) throw new Error(`recordDerivedMovement cannot write ${row.type} rows`);
	if (!isNum(row.qtyBase) || !isNum(row.occurredAt))
		throw new ValidationError({ qty: 'Enter a valid number' });
	const ok =
		rule === 'negative'
			? row.qtyBase < 0
			: rule === 'positive'
				? row.qtyBase > 0
				: row.qtyBase !== 0 || row.lotCountedBase != null;
	if (!ok) throw new Error(`A ${row.type} movement ${SIGN_MESSAGE[rule]}`);
	await requireItem(db, row.itemId);
	await assertAfterMeasureChange(db, row.itemId, row.occurredAt);
	return await insertMovement(db, row);
}

export async function recordOpening(
	db: CoreDb,
	input: {
		itemId: string;
		qtyBase: number;
		unitCostCents: number;
		occurredAt: number;
		userId: string | null;
		note?: string;
	}
): Promise<CostedMovement> {
	const errors: Record<string, string> = {};
	if (!(isNum(input.qtyBase) && input.qtyBase > 0)) errors.qty = 'Quantity must be greater than 0';
	if (!(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return await withTransaction(db, async (t) => {
		await requireItem(t, input.itemId);
		await assertAfterMeasureChange(t, input.itemId, input.occurredAt);
		return await withCascade(t, {
			itemId: input.itemId,
			type: 'opening',
			qtyBase: input.qtyBase,
			unitCostCents: input.unitCostCents,
			occurredAt: input.occurredAt,
			createdBy: input.userId,
			note: input.note
		});
	});
}

/**
 * Stock bought on an expense line. Runs inside the caller's transaction. Re-costs later kits and
 * batches unless `cascade: false`, for a caller that writes several rows and cascades once.
 */
export async function recordPurchase(
	db: CoreDb,
	input: {
		itemId: string;
		qtyBase: number;
		totalCents: number;
		occurredAt: number;
		userId: string | null;
		expenseLineId: string;
	},
	opts: { cascade?: boolean } = {}
): Promise<CostedMovement> {
	const errors: Record<string, string> = {};
	if (!(isNum(input.qtyBase) && input.qtyBase > 0)) errors.qty = 'Quantity must be greater than 0';
	if (!(isNum(input.totalCents) && input.totalCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	const row = {
		itemId: input.itemId,
		type: 'purchase' as const,
		qtyBase: input.qtyBase,
		unitCostCents: input.totalCents / input.qtyBase,
		occurredAt: input.occurredAt,
		createdBy: input.userId,
		expenseLineId: input.expenseLineId
	};
	// One unit: the row and its cascade land together (a savepoint inside the caller's transaction).
	return await withTransaction(db, async (t) => {
		await requireItem(t, input.itemId);
		await assertAfterMeasureChange(t, input.itemId, input.occurredAt);
		if (opts.cascade === false) return { ...(await insertMovement(t, row)), cascade: NO_CHANGE };
		return await withCascade(t, row);
	});
}

export async function overrideAverageCost(
	db: CoreDb,
	input: {
		itemId: string;
		unitCostCents: number;
		occurredAt: number;
		userId: string | null;
		note?: string;
	}
): Promise<CostedMovement> {
	const errors: Record<string, string> = {};
	if (!(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return await withTransaction(db, async (t) => {
		await requireItem(t, input.itemId);
		await assertAfterMeasureChange(t, input.itemId, input.occurredAt);
		return await withCascade(t, {
			itemId: input.itemId,
			type: 'cost_override',
			qtyBase: 0,
			unitCostCents: input.unitCostCents,
			occurredAt: input.occurredAt,
			createdBy: input.userId,
			note: input.note
		});
	});
}

/** What was on hand at a time, by the rows dated up to it. */
export async function onHandAt(db: CoreDb, itemId: string, at: number): Promise<number> {
	const rows = await db
		.select()
		.from(stockMovements)
		.where(
			and(
				eq(stockMovements.itemId, itemId),
				isNull(stockMovements.voidedAt),
				lte(stockMovements.occurredAt, at)
			)
		)
		.all();
	return replayLedger(rows.map(toEntry), 0).onHandBase;
}

/**
 * On hand becomes what was counted at that time; rows dated after it still count. A count that
 * matches is kept too, without being an adjustment: it holds against work entered later but dated
 * before it.
 */
export async function recordCount(
	db: CoreDb,
	input: {
		occurredAt: number;
		userId: string | null;
		counts: { itemId: string; actualBase: number; reason: string }[];
	}
): Promise<{ adjusted: number }> {
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	return await withTransaction(db, async (t) => {
		let adjusted = 0;
		for (const c of input.counts) {
			if (!isNum(c.actualBase)) throw new ValidationError({ actual: 'Enter a valid number' });
			await requireItem(t, c.itemId);
			await assertAfterMeasureChange(t, c.itemId, input.occurredAt);
			// Counting clears the recount note an unconverted measure change left.
			await t.update(items).set({ needsCountAt: null }).where(eq(items.id, c.itemId)).run();
			const diff = c.actualBase - (await onHandAt(t, c.itemId, input.occurredAt));
			const changed = Math.abs(diff) > EPSILON;
			if (changed && !c.reason?.trim())
				throw new ValidationError({ reason: 'Give a reason for the change' });
			await insertMovement(t, {
				itemId: c.itemId,
				type: 'adjustment',
				qtyBase: changed ? diff : 0,
				unitCostCents: null,
				countedBase: c.actualBase,
				occurredAt: input.occurredAt,
				createdBy: input.userId,
				note: c.reason
			});
			if (changed) adjusted++;
		}
		return { adjusted };
	});
}

/** Voids one row; a purchase-like row re-costs the sessions and packs dated on or after it. */
export async function voidMovement(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<CascadeResult> {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for voiding' });
	return await withTransaction(db, async (t) => {
		const row = await t.select().from(stockMovements).where(eq(stockMovements.id, id)).get();
		if (!row) throw new ValidationError({ movement: 'Entry not found' });
		if (row.eventSupplyId !== null)
			throw new ValidationError({
				movement: "This came from an event's supplies - change it on the event"
			});
		if (row.orderExtraId !== null)
			throw new ValidationError({
				movement: "This came from an order's extras - move the order back from Picked up instead"
			});
		if (row.expenseLineId !== null)
			throw new ValidationError({
				movement: 'This came from an expense - void the expense instead'
			});
		if (row.makeLineId !== null)
			throw new ValidationError({
				movement: 'This came from a make session - void the session instead'
			});
		if (row.packLineId !== null)
			throw new ValidationError({
				movement: 'This came from a pack - void the pack instead'
			});
		if (row.lotId !== null)
			throw new ValidationError({
				movement: 'This came from a lot - void the session or lot instead'
			});
		if (row.voidedAt !== null) return NO_CHANGE;
		await t
			.update(stockMovements)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(eq(stockMovements.id, id))
			.run();
		await recomputeItem(t, row.itemId);
		return COST_BASIS_TYPES.includes(row.type)
			? await cascadeCosts(t, [row.itemId], row.occurredAt)
			: NO_CHANGE;
	});
}

/**
 * Voids the purchase rows of these expense lines, recomputing each affected item once, then
 * re-costs later kits and batches unless `cascade: false` (the caller cascades once).
 */
export async function voidPurchases(
	db: CoreDb,
	expenseLineIds: string[],
	reason: string,
	now: number,
	opts: { cascade?: boolean } = {}
): Promise<CascadeResult> {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for voiding' });
	if (expenseLineIds.length === 0) return NO_CHANGE;
	return await withTransaction(db, async (t) => {
		const live = and(
			inArray(stockMovements.expenseLineId, expenseLineIds),
			isNull(stockMovements.voidedAt)
		);
		const rows = await t
			.select({ itemId: stockMovements.itemId, at: stockMovements.occurredAt })
			.from(stockMovements)
			.where(live)
			.all();
		if (rows.length === 0) return NO_CHANGE;
		await t
			.update(stockMovements)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(live)
			.run();
		const itemIds = [...new Set(rows.map((r) => r.itemId))];
		for (const itemId of itemIds) await recomputeItem(t, itemId);
		if (opts.cascade === false) return NO_CHANGE;
		return await cascadeCosts(t, itemIds, Math.min(...rows.map((r) => r.at)));
	});
}

export async function listMovements(
	db: CoreDb,
	itemId: string,
	opts: { includeVoided?: boolean } = {}
): Promise<Movement[]> {
	const where = opts.includeVoided
		? eq(stockMovements.itemId, itemId)
		: and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt));
	return (
		await db
			.select()
			.from(stockMovements)
			.where(where)
			.orderBy(
				desc(stockMovements.occurredAt),
				desc(stockMovements.createdAt),
				desc(stockMovements.id)
			)
			.all()
	).map(toMovement);
}

/** The make session or pack each derived row came from, by movement id (other rows are left out). */
export async function derivedSources(
	db: CoreDb,
	movements: Pick<LedgerEntry, 'id' | 'makeLineId' | 'packLineId'>[]
): Promise<Map<string, { sessionId: string | null; packId: string | null }>> {
	const out = new Map<string, { sessionId: string | null; packId: string | null }>();
	const makeIds = movements.flatMap((m) => (m.makeLineId ? [m.makeLineId] : []));
	const packIds = movements.flatMap((m) => (m.packLineId ? [m.packLineId] : []));
	const sessionOf = new Map(
		makeIds.length
			? (
					await db
						.select({ id: makeSessionLines.id, sessionId: makeSessionLines.sessionId })
						.from(makeSessionLines)
						.where(inArray(makeSessionLines.id, makeIds))
						.all()
				).map((r) => [r.id, r.sessionId])
			: []
	);
	const packOf = new Map(
		packIds.length
			? (
					await db
						.select({ id: packLines.id, packId: packLines.packId })
						.from(packLines)
						.where(inArray(packLines.id, packIds))
						.all()
				).map((r) => [r.id, r.packId])
			: []
	);
	for (const m of movements) {
		const sessionId = (m.makeLineId && sessionOf.get(m.makeLineId)) || null;
		const packId = (m.packLineId && packOf.get(m.packLineId)) || null;
		if (sessionId || packId) out.set(m.id, { sessionId, packId });
	}
	return out;
}
