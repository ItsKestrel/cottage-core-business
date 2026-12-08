import { and, asc, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items, lots, stockMovements } from '../db/schema';
import { ValidationError } from '../errors';
import { recomputeLot, useLot } from '../kitchen/lots';
import { avgCostAt, costKnown, recomputeItem, recordDerivedMovement } from './ledger';

// Stock an event's supply line or an order's free extra takes out, and what of it comes back.
// A bought item goes out as one take_out row at its average cost and comes back as came_back
// rows at that cost; a made item is used from its open lots, oldest first, and what comes back
// goes into the lots it came from. Every cost is read back from these rows.

export type TakeLink = { eventSupplyId: string } | { orderExtraId: string };

const EPSILON = 1e-9;
const tidy = (n: number) => Math.round(n * 1e9) / 1e9;
const TAKE_TYPES = ['take_out', 'lot_use'] as const;
const BACK_TYPES = ['came_back', 'lot_return'] as const;

const linkFields = (link: TakeLink) =>
	'eventSupplyId' in link
		? { eventSupplyId: link.eventSupplyId, orderExtraId: null }
		: { eventSupplyId: null, orderExtraId: link.orderExtraId };

const linkWhere = (link: TakeLink): SQL =>
	'eventSupplyId' in link
		? eq(stockMovements.eventSupplyId, link.eventSupplyId)
		: eq(stockMovements.orderExtraId, link.orderExtraId);

type Row = typeof stockMovements.$inferSelect;

function liveRows(db: AppDb, link: TakeLink, types: readonly Row['type'][]): Row[] {
	return db
		.select()
		.from(stockMovements)
		.where(
			and(
				linkWhere(link),
				isNull(stockMovements.voidedAt),
				inArray(stockMovements.type, [...types])
			)
		)
		.orderBy(desc(stockMovements.createdAt))
		.all();
}

/** Voids rows and re-derives the lots and items they touched. */
function voidRows(t: AppDb, rows: Row[], reason: string, now: number): void {
	if (!rows.length) return;
	t.update(stockMovements)
		.set({ voidedAt: now, voidReason: reason })
		.where(
			inArray(
				stockMovements.id,
				rows.map((r) => r.id)
			)
		)
		.run();
	for (const lotId of new Set(rows.flatMap((r) => (r.lotId ? [r.lotId] : []))))
		recomputeLot(t, lotId);
	for (const itemId of new Set(rows.map((r) => r.itemId))) recomputeItem(t, itemId);
}

/**
 * Takes `qtyBase` of the item out of stock for the link. Runs inside the caller's transaction.
 * A made item takes only what its lots hold; `costKnown` is false when that fell short or a
 * lot had no cost.
 */
export function takeStock(
	t: AppDb,
	input: {
		itemId: string;
		qtyBase: number;
		link: TakeLink;
		at: number;
		userId: string | null;
		note: string;
	}
): { takenBase: number; costCents: number; costKnown: boolean } {
	const item = t.select().from(items).where(eq(items.id, input.itemId)).get();
	if (!item) throw new ValidationError({ item: 'Item not found' });
	if (!(input.qtyBase > 0)) throw new ValidationError({ qty: 'Must be greater than 0' });
	const link = linkFields(input.link);
	if (item.kind !== 'made') {
		const unit = avgCostAt(t, item.id, input.at);
		recordDerivedMovement(t, {
			itemId: item.id,
			type: 'take_out',
			qtyBase: -input.qtyBase,
			unitCostCents: unit,
			occurredAt: input.at,
			createdBy: input.userId,
			note: input.note,
			...link
		});
		return {
			takenBase: input.qtyBase,
			costCents: input.qtyBase * unit,
			costKnown: costKnown(t, item.id, unit)
		};
	}
	const pool = t
		.select()
		.from(lots)
		.where(
			and(
				eq(lots.itemId, item.id),
				eq(lots.status, 'open'),
				eq(lots.kit, false),
				isNull(lots.voidedAt)
			)
		)
		.orderBy(asc(lots.occurredAt), asc(lots.createdAt), asc(lots.id))
		.all();
	let left = input.qtyBase;
	let taken = 0;
	let cost = 0;
	let known = true;
	for (const lot of pool) {
		if (left <= EPSILON) break;
		const take = tidy(Math.min(lot.remainingBase, left));
		if (take <= EPSILON) continue;
		useLot(t, {
			lotId: lot.id,
			qtyBase: take,
			occurredAt: input.at,
			userId: input.userId,
			note: input.note,
			...link
		});
		taken += take;
		left = tidy(left - take);
		cost += take * (lot.unitCostCents ?? 0);
		if (!costKnown(t, item.id, lot.unitCostCents)) known = false;
	}
	if (left > EPSILON) known = false;
	return { takenBase: tidy(taken), costCents: cost, costKnown: known };
}

/**
 * Records that `qtyBase` of what the link took came back, replacing any earlier record: into
 * the lots it came from (the most recently taken-from first, each up to what it gave), or for a
 * bought item at the cost it went out at. More than was taken is capped at what was taken.
 */
export function bringBack(
	t: AppDb,
	link: TakeLink,
	qtyBase: number,
	at: number,
	userId: string | null
): void {
	if (!(qtyBase >= 0)) throw new ValidationError({ qty: 'Enter how much came back' });
	voidRows(t, liveRows(t, link, BACK_TYPES), 'Came back changed', at);
	let left = qtyBase;
	const fields = linkFields(link);
	for (const row of liveRows(t, link, TAKE_TYPES)) {
		if (left <= EPSILON) break;
		const back = tidy(Math.min(left, -row.qtyBase));
		if (back <= EPSILON) continue;
		left = tidy(left - back);
		recordDerivedMovement(t, {
			itemId: row.itemId,
			type: row.type === 'lot_use' ? 'lot_return' : 'came_back',
			qtyBase: back,
			unitCostCents: row.unitCostCents,
			occurredAt: at,
			createdBy: userId,
			lotId: row.lotId,
			...fields
		});
		if (!row.lotId) continue;
		recomputeLot(t, row.lotId);
		// A lot tossed or returned since holds what came back: it is open again.
		const lot = t.select().from(lots).where(eq(lots.id, row.lotId)).get()!;
		if ((lot.status === 'written_off' || lot.status === 'returned') && lot.remainingBase > EPSILON)
			t.update(lots).set({ status: 'open', closedAt: null }).where(eq(lots.id, lot.id)).run();
	}
}

/** Voids everything the link took out and brought back, as if it never happened. */
export function voidTaken(t: AppDb, link: TakeLink, reason: string, now: number): void {
	voidRows(t, liveRows(t, link, [...TAKE_TYPES, ...BACK_TYPES]), reason, now);
}

/** What the link took out, what it used (taken out less came back) and that cost, from its live rows. */
export function usedCost(
	db: AppDb,
	link: TakeLink
): { takenBase: number; usedBase: number; costCents: number; costKnown: boolean } {
	let takenBase = 0;
	let usedBase = 0;
	let costCents = 0;
	let known = true;
	for (const r of liveRows(db, link, [...TAKE_TYPES, ...BACK_TYPES])) {
		usedBase -= r.qtyBase;
		costCents -= r.qtyBase * (r.unitCostCents ?? 0);
		if (r.qtyBase < 0) {
			takenBase -= r.qtyBase;
			if (!costKnown(db, r.itemId, r.unitCostCents)) known = false;
		}
	}
	return {
		takenBase: tidy(takenBase),
		usedBase: tidy(usedBase),
		costCents: tidy(costCents),
		costKnown: known
	};
}
