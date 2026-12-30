import { and, asc, eq, isNotNull, isNull, lte, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { eventSupplies, events, items } from '../db/schema';
import { ValidationError } from '../errors';
import { bringBack, takeStock, usedCost, voidTaken } from '../inventory/take';
import { unitsOf } from '../recipes/links';
import type { ItemKind } from '../inventory/items';
import { UNITS, formatQty, fromBase, toBase, unitsFor, type UnitId } from '../../units';
import { mapSeq } from '../async';
import { newId } from '../action-scope';

// What an event takes along that isn't sold (toppings, napkins, sample cups). While planned they
// count toward shopping and what to make; taken, they come out of stock; per container a quarter
// choice says what came back. Used = taken less came back, and its cost is the event's.

export type SupplyInput = { itemId: string; containers: number; qtyEach: number; unit: UnitId };

export type SupplyView = {
	id: string;
	itemId: string;
	name: string;
	kind: ItemKind;
	containers: number;
	qtyEach: number;
	unit: UnitId;
	/** "2 × 1 cup". */
	amountText: string;
	taken: boolean;
	/** "only 1 cup was in stock" when a made item's lots held less than the line. */
	shortText: string | null;
	/** Quarters (0 to 4) per container; null until recorded. */
	cameBack: number[] | null;
	/** "Used 1.5 cup", once what came back is recorded. */
	usedText: string | null;
	costKnown: boolean;
};

export type SupplyChoice = {
	id: string;
	name: string;
	kind: ItemKind;
	displayUnit: UnitId;
	unitOptions: { id: UnitId; label: string }[];
};

const EPSILON = 1e-9;
const DIMENSION_WORD = {
	mass: 'weight',
	volume: 'volume',
	count: 'count',
	batch: 'batch'
} as const;
const NOTE = (eventName: string) => `Taken to ${eventName}`;

type SupplyRow = typeof eventSupplies.$inferSelect;
type ItemRow = typeof items.$inferSelect;

const link = (id: string) => ({ eventSupplyId: id });
const wantBase = (r: SupplyRow) => r.containers * r.qtyEachBase;
const amount = (qty: number, unit: UnitId) => `${formatQty(qty)} ${UNITS[unit].label}`;

function parseCameBack(text: string | null): number[] | null {
	if (text === null) return null;
	try {
		const v = JSON.parse(text);
		return Array.isArray(v) ? v.map(Number) : null;
	} catch {
		return null;
	}
}

async function supplyRow(db: CoreDb, id: string): Promise<SupplyRow> {
	const r = await db.select().from(eventSupplies).where(eq(eventSupplies.id, id)).get();
	if (!r) throw new ValidationError({ supply: 'Supply not found' });
	return r;
}

async function eventRow(db: CoreDb, id: string) {
	const e = await db.select().from(events).where(eq(events.id, id)).get();
	if (!e) throw new ValidationError({ event: 'Event not found' });
	return e;
}

/**
 * The errors for an item and an amount of it (`item`, `qty`, `unit`) added to `errors`, and the
 * amount in the item's base unit when they are fine. Shared with order extras.
 */
export async function itemAmountErrors(
	db: CoreDb,
	input: { itemId: string; qty: number; unit: UnitId },
	errors: Record<string, string>
): Promise<{ item: ItemRow; qtyBase: number } | null> {
	const item = input.itemId
		? await db.select().from(items).where(eq(items.id, input.itemId)).get()
		: undefined;
	if (!item || item.archivedAt !== null) errors.item = 'Choose an item';
	if (!(Number.isFinite(input.qty) && input.qty > 0)) errors.qty = 'Must be greater than 0';
	if (item && !unitsFor(unitsOf(item)).includes(input.unit))
		errors.unit = `Pick a ${DIMENSION_WORD[item.dimension]} unit for ${item.name}`;
	if (Object.keys(errors).length) return null;
	return { item: item!, qtyBase: toBase(input.qty, input.unit, unitsOf(item!)) };
}

/** Checks the input and works out one container in the item's base unit. */
async function checked(
	db: CoreDb,
	input: SupplyInput
): Promise<{ item: ItemRow; qtyEachBase: number }> {
	const errors: Record<string, string> = {};
	if (!Number.isInteger(input.containers) || input.containers < 1 || input.containers > 99)
		errors.containers = 'Enter 1 to 99';
	const ok = await itemAmountErrors(
		db,
		{ itemId: input.itemId, qty: input.qtyEach, unit: input.unit },
		errors
	);
	if (!ok) throw new ValidationError(errors);
	return { item: ok.item, qtyEachBase: ok.qtyBase };
}

/** Takes one line out of stock now. Runs inside the caller's transaction. */
async function takeLine(
	t: CoreDb,
	row: SupplyRow,
	eventName: string,
	userId: string | null,
	now: number
) {
	await takeStock(t, {
		itemId: row.itemId,
		qtyBase: wantBase(row),
		link: link(row.id),
		at: now,
		userId,
		note: NOTE(eventName)
	});
	await t.update(eventSupplies).set({ takenAt: now }).where(eq(eventSupplies.id, row.id)).run();
}

export async function listSupplies(db: CoreDb, eventId: string): Promise<SupplyView[]> {
	return await mapSeq(
		await db
			.select({ s: eventSupplies, item: items })
			.from(eventSupplies)
			.innerJoin(items, eq(items.id, eventSupplies.itemId))
			.where(eq(eventSupplies.eventId, eventId))
			.orderBy(asc(eventSupplies.position))
			.all(),
		async ({ s, item }) => {
			const unit = s.unit as UnitId;
			const units = unitsOf(item);
			const taken = s.takenAt !== null;
			const used = taken ? await usedCost(db, link(s.id)) : null;
			const short = used !== null && used.takenBase < wantBase(s) - EPSILON;
			const cameBack = parseCameBack(s.cameBack);
			return {
				id: s.id,
				itemId: item.id,
				name: item.name,
				kind: item.kind,
				containers: s.containers,
				qtyEach: s.qtyEach,
				unit,
				amountText: `${s.containers} × ${amount(s.qtyEach, unit)}`,
				taken,
				shortText: short
					? `only ${amount(fromBase(used!.takenBase, unit, units), unit)} was in stock`
					: null,
				cameBack,
				usedText:
					used && cameBack !== null
						? `Used ${amount(fromBase(used.usedBase, unit, units), unit)}`
						: null,
				costKnown: !used || (used.costKnown && !short)
			};
		}
	);
}

/** Adds a line; from the event's day on it is taken at once. */
export async function addSupply(
	db: CoreDb,
	eventId: string,
	input: SupplyInput,
	opts: { today: string; userId: string | null; now: number }
): Promise<void> {
	await withTransaction(db, async (t) => {
		const ev = await eventRow(t, eventId);
		const { qtyEachBase } = await checked(t, input);
		const last =
			(
				await t
					.select({ m: max(eventSupplies.position) })
					.from(eventSupplies)
					.where(eq(eventSupplies.eventId, eventId))
					.get()
			)?.m ?? 0;
		const id = newId('event-supply');
		await t
			.insert(eventSupplies)
			.values({
				id,
				eventId,
				itemId: input.itemId,
				position: last + 1,
				containers: input.containers,
				qtyEach: input.qtyEach,
				unit: input.unit,
				qtyEachBase,
				createdAt: opts.now,
				createdBy: opts.userId
			})
			.run();
		if (ev.date <= opts.today)
			await takeLine(t, await supplyRow(t, id), ev.name, opts.userId, opts.now);
	});
}

/** Changes a line that hasn't been taken yet. */
export async function updateSupply(db: CoreDb, id: string, input: SupplyInput): Promise<void> {
	await withTransaction(db, async (t) => {
		const row = await supplyRow(t, id);
		if (row.takenAt !== null)
			throw new ValidationError({ supply: 'Taken supplies can only be removed' });
		const { qtyEachBase } = await checked(t, input);
		await t
			.update(eventSupplies)
			.set({
				itemId: input.itemId,
				containers: input.containers,
				qtyEach: input.qtyEach,
				unit: input.unit,
				qtyEachBase
			})
			.where(eq(eventSupplies.id, id))
			.run();
	});
}

/** Removes a line; what it took and brought back is voided, as if never taken. */
export async function removeSupply(db: CoreDb, id: string, now: number): Promise<void> {
	await withTransaction(db, async (t) => {
		await supplyRow(t, id);
		await voidTaken(t, link(id), 'Removed from the supplies', now);
		await t.delete(eventSupplies).where(eq(eventSupplies.id, id)).run();
	});
}

/** Takes every line of the event not taken yet; returns how many. */
export async function takeSupplies(
	db: CoreDb,
	eventId: string,
	userId: string | null,
	now: number
): Promise<number> {
	return await withTransaction(db, async (t) => {
		const ev = await eventRow(t, eventId);
		const rows = await t
			.select()
			.from(eventSupplies)
			.where(and(eq(eventSupplies.eventId, eventId), isNull(eventSupplies.takenAt)))
			.orderBy(asc(eventSupplies.position))
			.all();
		for (const r of rows) await takeLine(t, r, ev.name, userId, now);
		return rows.length;
	});
}

/** Takes the untaken lines of every live event dated `today` or before; returns how many. */
export async function takeDueSupplies(db: CoreDb, today: string, now: number): Promise<number> {
	const due = await db
		.selectDistinct({ id: events.id })
		.from(eventSupplies)
		.innerJoin(events, eq(events.id, eventSupplies.eventId))
		.where(and(isNull(eventSupplies.takenAt), lte(events.date, today), isNull(events.archivedAt)))
		.orderBy(asc(events.date), asc(events.startTime))
		.all();
	// Oldest first; one event that fails is logged and skipped so the rest are still taken.
	let taken = 0;
	for (const e of due) {
		try {
			taken += await takeSupplies(db, e.id, null, now);
		} catch (err) {
			console.error('Could not take supplies for event', e.id, err);
		}
	}
	return taken;
}

/** Records, per container, how many quarters came back; replaces any earlier choice. */
export async function setCameBack(
	db: CoreDb,
	id: string,
	quarters: number[],
	userId: string | null,
	now: number
): Promise<void> {
	await withTransaction(db, async (t) => {
		const row = await supplyRow(t, id);
		if (row.takenAt === null) throw new ValidationError({ cameBack: 'Mark it taken first' });
		if (
			quarters.length !== row.containers ||
			!quarters.every((q) => Number.isInteger(q) && q >= 0 && q <= 4)
		)
			throw new ValidationError({ cameBack: 'Choose what came back for each container' });
		// A short take brings back the same share of what was actually taken.
		const want = row.containers * row.qtyEachBase;
		const share = want > 0 ? Math.min(1, (await usedCost(t, link(id))).takenBase / want) : 0;
		const back = (quarters.reduce((a, q) => a + q, 0) / 4) * row.qtyEachBase * share;
		await bringBack(t, link(id), back, now, userId);
		await t
			.update(eventSupplies)
			.set({ cameBack: JSON.stringify(quarters) })
			.where(eq(eventSupplies.id, id))
			.run();
	});
}

/** The cost of what the event's taken supplies used; missing when any cost is unknown. */
export async function eventSuppliesCost(
	db: CoreDb,
	eventId: string
): Promise<{ costCents: number; missing: boolean; taken: boolean }> {
	let costCents = 0;
	let missing = false;
	let taken = false;
	for (const s of await db
		.select()
		.from(eventSupplies)
		.where(and(eq(eventSupplies.eventId, eventId), isNotNull(eventSupplies.takenAt)))
		.all()) {
		const u = await usedCost(db, link(s.id));
		taken = true;
		costCents += u.costCents;
		if (!u.costKnown || u.takenBase < wantBase(s) - EPSILON) missing = true;
	}
	return { costCents, missing, taken };
}

/** The lines still only planned, as amounts of their items. */
export async function plannedSupplies(
	db: CoreDb,
	eventId: string
): Promise<{ itemId: string; qtyBase: number }[]> {
	return (
		await db
			.select()
			.from(eventSupplies)
			.where(and(eq(eventSupplies.eventId, eventId), isNull(eventSupplies.takenAt)))
			.orderBy(asc(eventSupplies.position))
			.all()
	).map((r) => ({ itemId: r.itemId, qtyBase: wantBase(r) }));
}

/** Every live item, by name, with the units it can be entered in. */
export async function supplyChoices(db: CoreDb): Promise<SupplyChoice[]> {
	return (
		await db.select().from(items).where(isNull(items.archivedAt)).orderBy(asc(items.name)).all()
	).map((i) => ({
		id: i.id,
		name: i.name,
		kind: i.kind,
		displayUnit: i.displayUnit as UnitId,
		unitOptions: unitsFor(unitsOf(i)).map((u) => ({ id: u, label: UNITS[u].label }))
	}));
}
