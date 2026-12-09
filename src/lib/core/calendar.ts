import { and, gte, isNull, lte } from 'drizzle-orm';
import type { CoreDb } from './db/types';
import { events } from './db/schema';
import { getSettings } from './settings';
import { todayYmd } from '../dates';
import { monthGrid } from '../month-grid';
import { listOrders, orderTitle, type OrderStatus, type OrderSummary } from './orders/orders';

export type CalendarEntry =
	| {
			kind: 'event';
			id: string;
			date: string;
			/** The start time. */
			time: string | null;
			endTime: string | null;
			title: string;
			location: string | null;
			/** The planned booth fee, or null when there is none. */
			boothFeeCents: number | null;
			href: string;
	  }
	| {
			kind: 'order';
			id: string;
			date: string;
			time: string | null;
			title: string;
			status: OrderStatus;
			balanceCents: number;
			overdue: boolean;
			href: string;
	  };

const PAST_CAP = 60;

type EventRow = typeof events.$inferSelect;

const fromEvent = (e: EventRow): CalendarEntry => ({
	kind: 'event',
	id: e.id,
	date: e.date,
	time: e.startTime,
	endTime: e.endTime,
	title: e.name,
	location: e.location,
	boothFeeCents: e.boothFeeCents && e.boothFeeCents > 0 ? e.boothFeeCents : null,
	href: `/events/${e.id}`
});

const fromOrder = (o: OrderSummary): CalendarEntry => ({
	kind: 'order',
	id: o.id,
	date: o.dueDate,
	time: o.dueTime,
	title: orderTitle(o),
	status: o.status,
	balanceCents: o.balanceCents,
	overdue: o.overdue,
	href: `/orders/${o.id}`
});

/** Soonest first; within a day no time first, then by time, events before orders. */
function bySoonest(a: CalendarEntry, b: CalendarEntry): number {
	return (
		a.date.localeCompare(b.date) ||
		(a.time ?? '').localeCompare(b.time ?? '') ||
		(a.kind === b.kind ? 0 : a.kind === 'event' ? -1 : 1) ||
		a.title.localeCompare(b.title)
	);
}

/**
 * Live events and every order, for the calendar list. `upcoming` is today on, soonest first,
 * with open orders already past due at the top (`overdue`). `past` is the rest, newest first,
 * at most 60; a cancelled order is always past.
 */
export async function calendarEntries(
	db: CoreDb,
	today: string
): Promise<{ upcoming: CalendarEntry[]; past: CalendarEntry[] }> {
	const all = [
		...(await db.select().from(events).where(isNull(events.archivedAt)).all()).map(fromEvent),
		...(await listOrders(db, { status: 'all', today })).map(fromOrder)
	];
	const upcoming: CalendarEntry[] = [];
	const overdue: CalendarEntry[] = [];
	const past: CalendarEntry[] = [];
	for (const e of all) {
		if (e.kind === 'order' && e.overdue) overdue.push(e);
		else if (e.kind === 'order' && e.status === 'cancelled') past.push(e);
		else (e.date >= today ? upcoming : past).push(e);
	}
	return {
		upcoming: [...overdue.sort(bySoonest), ...upcoming.sort(bySoonest)],
		past: past.sort((a, b) => bySoonest(b, a)).slice(0, PAST_CAP)
	};
}

/**
 * The entries on each day of the month's grid, keyed by date. Every day of the grid is a key
 * (with [] when nothing is on), including the next and previous months' days that fill its
 * first and last weeks. `today` defaults to the business's today, for `overdue`.
 */
export async function monthEntries(
	db: CoreDb,
	month: string,
	today?: string
): Promise<Map<string, CalendarEntry[]>> {
	today ??= todayYmd((await getSettings(db))?.timezone ?? 'UTC');
	const days = monthGrid(month);
	const from = days[0];
	const to = days[days.length - 1];
	const out = new Map<string, CalendarEntry[]>(days.map((d) => [d, []]));
	const live = (
		await db
			.select()
			.from(events)
			.where(and(isNull(events.archivedAt), gte(events.date, from), lte(events.date, to)))
			.all()
	).map(fromEvent);
	const due = (await listOrders(db, { status: 'all', today }))
		.filter((o) => o.dueDate >= from && o.dueDate <= to)
		.map(fromOrder);
	for (const e of [...live, ...due].sort(bySoonest)) out.get(e.date)!.push(e);
	return out;
}
