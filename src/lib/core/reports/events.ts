import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events, expenses, sales, writeOffs } from '../db/schema';
import { boothFeeExpense, getEvent, type EventRow } from '../events/events';
import { eventSuppliesCost } from '../events/supplies';
import type { Range } from '../../report-period';
import { mapSeq } from '../async';

export type EventSummary = {
	eventId: string;
	name: string;
	date: string;
	salesCents: number;
	discountCents: number;
	taxCents: number;
	cogsCents: number;
	giveawayCostCents: number;
	tossedCostCents: number;
	/** What the event's taken supplies used (taken less came back): a cost of the event, not waste. */
	suppliesCostCents: number;
	/** Whether any supply line has been taken. */
	suppliesTaken: boolean;
	boothFee:
		| { recorded: true; cents: number; expenseId: string }
		| { recorded: false; cents: number | null };
	otherExpensesCents: number;
	profitCents: number;
	costsMissing: boolean;
};

/** A sale's amount for an event: what was charged, without the tax. */
const saleNetCents = (s: { totalCents: number; taxCents: number }) => s.totalCents - s.taxCents;

async function summarize(db: CoreDb, e: EventRow): Promise<EventSummary> {
	let salesCents = 0;
	let discountCents = 0;
	let taxCents = 0;
	let cogsCents = 0;
	let costsMissing = false;
	// Everything tagged to the event counts, whatever its own date.
	for (const s of await db
		.select()
		.from(sales)
		.where(and(eq(sales.eventId, e.id), isNull(sales.voidedAt)))
		.all()) {
		salesCents += saleNetCents(s);
		discountCents += s.discountCents;
		taxCents += s.taxCents;
		cogsCents += s.costCents;
		if (s.costIncomplete) costsMissing = true;
	}

	let giveawayCostCents = 0;
	let tossedCostCents = 0;
	for (const w of await db
		.select()
		.from(writeOffs)
		.where(and(eq(writeOffs.eventId, e.id), isNull(writeOffs.voidedAt)))
		.all()) {
		if (w.kind === 'given_away') giveawayCostCents += w.costCents;
		else tossedCostCents += w.costCents;
	}

	const supplies = await eventSuppliesCost(db, e.id);
	if (supplies.missing) costsMissing = true;

	const boothId = await boothFeeExpense(db, e.id);
	let boothCents = 0;
	let otherExpensesCents = 0;
	for (const x of await db
		.select()
		.from(expenses)
		.where(and(eq(expenses.eventId, e.id), isNull(expenses.voidedAt)))
		.all()) {
		if (x.id === boothId) boothCents = x.businessCents;
		else otherExpensesCents += x.businessCents;
	}

	const boothFee: EventSummary['boothFee'] = boothId
		? { recorded: true, cents: boothCents, expenseId: boothId }
		: { recorded: false, cents: e.boothFeeCents && e.boothFeeCents > 0 ? e.boothFeeCents : null };

	return {
		eventId: e.id,
		name: e.name,
		date: e.date,
		salesCents,
		discountCents,
		taxCents,
		cogsCents,
		giveawayCostCents,
		tossedCostCents,
		suppliesCostCents: supplies.costCents,
		suppliesTaken: supplies.taken,
		boothFee,
		otherExpensesCents,
		profitCents:
			salesCents -
			cogsCents -
			giveawayCostCents -
			tossedCostCents -
			supplies.costCents -
			(boothFee.recorded ? boothFee.cents : 0) -
			otherExpensesCents,
		costsMissing
	};
}

/** One event's whole-event figures, or null when it does not exist. */
export async function eventSummary(db: CoreDb, eventId: string): Promise<EventSummary | null> {
	const e = await getEvent(db, eventId);
	return e ? await summarize(db, e) : null;
}

/** Live events dated in the range, by date. */
export async function eventsInRange(db: CoreDb, r: Range): Promise<EventSummary[]> {
	return await mapSeq(
		await db
			.select()
			.from(events)
			.where(and(isNull(events.archivedAt), gte(events.date, r.from), lte(events.date, r.to)))
			.orderBy(asc(events.date), asc(events.startTime), asc(events.createdAt))
			.all(),
		async (e) => await summarize(db, e)
	);
}

/** Each event's sales (as `eventSummary` counts them) in one query; an event with none reads 0. */
export async function eventSalesByIds(db: CoreDb, ids: string[]): Promise<Map<string, number>> {
	const out = new Map<string, number>(ids.map((id) => [id, 0]));
	if (ids.length === 0) return out;
	for (const s of await db
		.select()
		.from(sales)
		.where(and(inArray(sales.eventId, ids), isNull(sales.voidedAt)))
		.all())
		out.set(s.eventId!, (out.get(s.eventId!) ?? 0) + saleNetCents(s));
	return out;
}

/** How many non-voided sales are tagged to the event. */
export async function eventSaleCount(db: CoreDb, eventId: string): Promise<number> {
	return (await db
		.select({ n: sql<number>`count(*)` })
		.from(sales)
		.where(and(eq(sales.eventId, eventId), isNull(sales.voidedAt)))
		.get())!.n;
}
