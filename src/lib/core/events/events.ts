import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/types';
import { expenseLines, expenses, events } from '../db/schema';
import { ValidationError } from '../errors';
import { getSettings } from '../settings';
import { recordExpense } from '../expenses/expenses';
import { receiptsDir } from '../expenses/receipts';
import { todayYmd } from '../../dates';
import type { TaxSetup } from '../../sale-math';

export type EventRow = typeof events.$inferSelect;

export type EventInput = {
	name: string;
	date: string;
	startTime?: string | null;
	endTime?: string | null;
	location?: string | null;
	boothFeeCents?: number | null;
	taxRateBps?: number | null;
	notes?: string;
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(s: string): boolean {
	const m = DATE.exec(s);
	if (!m) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.toISOString().slice(0, 10) === s;
}

function clean(input: EventInput) {
	const errors: Record<string, string> = {};
	const name = input.name.trim();
	if (name === '') errors.name = 'Enter a name';
	if (!validDate(input.date)) errors.date = 'Enter a date';
	const start = input.startTime || null;
	const end = input.endTime || null;
	if ((start && !TIME.test(start)) || (end && !TIME.test(end)))
		errors.endTime = 'Enter a time like 09:30';
	else if (start && end && end <= start) errors.endTime = 'End must be after start';
	const bps = input.taxRateBps ?? null;
	if (bps !== null && (!Number.isInteger(bps) || bps < 0 || bps > 2500))
		errors.taxRate = 'Tax rate must be 0 to 25%';
	const fee = input.boothFeeCents ?? null;
	if (fee !== null && (!Number.isInteger(fee) || fee < 0))
		errors.boothFee = 'Enter an amount like 25';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return {
		name,
		date: input.date,
		startTime: start,
		endTime: end,
		location: input.location?.trim() || null,
		boothFeeCents: fee,
		taxRateBps: bps,
		notes: input.notes?.trim() || null
	};
}

/** `opts.id`: an id the device chose, for an event started on the selling screen. */
export function createEvent(
	db: AppDb,
	input: EventInput,
	opts: { id?: string; now?: number } = {}
): EventRow {
	const values = clean(input);
	return db
		.insert(events)
		.values({
			id: opts.id ?? crypto.randomUUID(),
			...values,
			createdAt: opts.now ?? Date.now()
		})
		.returning()
		.get();
}

export function updateEvent(db: AppDb, id: string, input: EventInput): EventRow {
	const values = clean(input);
	const row = db.update(events).set(values).where(eq(events.id, id)).returning().get();
	if (!row) throw new ValidationError({ event: 'Event not found' });
	return row;
}

export function archiveEvent(db: AppDb, id: string): void {
	db.update(events).set({ archivedAt: Date.now() }).where(eq(events.id, id)).run();
}

export function getEvent(db: AppDb, id: string): EventRow | null {
	return db.select().from(events).where(eq(events.id, id)).get() ?? null;
}

const byStart = (a: EventRow, b: EventRow) =>
	a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '');

/** Live events: today and later (soonest first), then earlier ones (latest first). */
export function listEvents(
	db: AppDb,
	now = new Date()
): { upcoming: EventRow[]; past: EventRow[] } {
	const today = todayYmd(getSettings(db)?.timezone ?? 'UTC', now);
	const live = db.select().from(events).where(isNull(events.archivedAt)).all();
	return {
		upcoming: live.filter((e) => e.date >= today).sort(byStart),
		past: live.filter((e) => e.date < today).sort((a, b) => byStart(b, a))
	};
}

export function eventsOn(db: AppDb, date: string): EventRow[] {
	return db
		.select()
		.from(events)
		.where(and(eq(events.date, date), isNull(events.archivedAt)))
		.orderBy(asc(events.startTime), asc(events.createdAt))
		.all();
}

/** The tax setup for a sale: the event's own rate when it has one, else the default. */
export function taxFor(db: AppDb, eventId: string | null): TaxSetup {
	const s = getSettings(db);
	const mode = s?.taxMode ?? 'off';
	const rate = eventId ? getEvent(db, eventId)?.taxRateBps : null;
	return { mode, rateBps: rate ?? s?.taxRateBps ?? 0 };
}

/** Today's events with the tax each one sells at, for the device to choose from. */
export function todayEvents(db: AppDb, now: number) {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const today = todayYmd(tz, new Date(now));
	return {
		today,
		timezone: tz,
		events: eventsOn(db, today).map((e) => ({ id: e.id, name: e.name, tax: taxFor(db, e.id) }))
	};
}

/** The expense category booth fees go under (seeded). */
export const BOOTH_CATEGORY = 'cat-booth-event-fees';

/** The id of the event's booth fee expense (not voided, tagged to it, in the booth category), or null. */
export function boothFeeExpense(db: AppDb, eventId: string): string | null {
	return (
		db
			.selectDistinct({ id: expenses.id })
			.from(expenses)
			.innerJoin(expenseLines, eq(expenseLines.expenseId, expenses.id))
			.where(
				and(
					eq(expenses.eventId, eventId),
					isNull(expenses.voidedAt),
					eq(expenseLines.categoryId, BOOTH_CATEGORY)
				)
			)
			.orderBy(desc(expenses.createdAt))
			.get()?.id ?? null
	);
}

/**
 * Records the event's booth fee as an expense: paid to the event, on its date (even one still
 * ahead), tagged with it. When one is already recorded it returns that one instead.
 */
export function recordBoothFee(
	db: AppDb,
	eventId: string,
	userId: string | null,
	now: number
): { expenseId: string } {
	const e = getEvent(db, eventId);
	if (!e) throw new ValidationError({ event: 'Event not found' });
	if (!e.boothFeeCents || e.boothFeeCents <= 0)
		throw new ValidationError({ boothFee: 'Add the booth fee to the event first' });
	const existing = boothFeeExpense(db, eventId);
	if (existing) return { expenseId: existing };
	const { id } = recordExpense(
		db,
		{
			spentOn: e.date,
			amountCents: e.boothFeeCents,
			categoryId: BOOTH_CATEGORY,
			payee: e.name.slice(0, 60),
			lines: [],
			userId,
			eventId
		},
		{
			timeZone: getSettings(db)?.timezone ?? 'UTC',
			now,
			receiptsDir: receiptsDir(),
			allowFuture: true
		}
	);
	return { expenseId: id };
}
