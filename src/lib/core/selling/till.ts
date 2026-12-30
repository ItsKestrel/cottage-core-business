import { and, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { paymentTypes, sales, tills } from '../db/schema';
import { ValidationError } from '../errors';
import { getEvent } from '../events/events';
import { rangeWindow, ymdOf } from '../reports/rows';
import { getSettings } from '../settings';
import { newId } from '../action-scope';

export type TillField = 'start' | 'counted';

export type TillFigures = {
	startCents: number | null;
	cashSalesCents: number;
	expectedCents: number | null;
	countedCents: number | null;
	overShortCents: number | null;
	updatedAt: number | null;
	updatedBy: string | null;
};

const MAX_CENTS = 99_999_999;
export const AMOUNT_ERROR = 'Enter an amount like 100 or 100.00';
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** One till per event, or per business day when selling with no event. */
export function tillKey(eventId: string | null, day: string): string {
	return eventId ? `event:${eventId}` : `day:${day}`;
}

const rowOf = async (db: CoreDb, key: string) =>
	await db.select().from(tills).where(eq(tills.key, key)).get();

/**
 * Sets the starting cash or the counted amount. A value entered before the one already kept
 * (`at` earlier) is ignored, so a device that syncs late can't undo a later correction.
 */
export async function setTill(
	db: CoreDb,
	input: {
		eventId: string | null;
		day: string;
		field: TillField;
		cents: number | null;
		at: number;
		userId: string | null;
	}
): Promise<void> {
	const { eventId, day, field, cents, at, userId } = input;
	if (cents !== null && !(Number.isInteger(cents) && cents >= 0 && cents <= MAX_CENTS))
		throw new ValidationError({ till: AMOUNT_ERROR });
	if (eventId !== null && !(await getEvent(db, eventId)))
		throw new ValidationError({ till: 'Event not found' });
	if (eventId === null && !YMD.test(day)) throw new ValidationError({ till: 'Pick a day' });
	await withTransaction(db, async (t) => {
		const key = tillKey(eventId, day);
		const row = await rowOf(t, key);
		const setAt = field === 'start' ? row?.startSetAt : row?.countedSetAt;
		if (setAt != null && setAt > at) return;
		const current = field === 'start' ? row?.startCents : row?.countedCents;
		const values =
			field === 'start'
				? { startCents: cents, startSetAt: at }
				: { countedCents: cents, countedSetAt: at };
		if (!row) {
			await t
				.insert(tills)
				.values({
					id: newId('till'),
					key,
					eventId,
					day: eventId ? null : day,
					...values,
					updatedAt: at,
					updatedBy: userId
				})
				.run();
			return;
		}
		const changed = (current ?? null) !== cents;
		await t
			.update(tills)
			.set(changed ? { ...values, updatedAt: at, updatedBy: userId } : values)
			.where(eq(tills.id, row.id))
			.run();
	});
}

/** Live cash sales: the event's (whatever their date), or the day's with no event. */
async function cashSalesCents(db: CoreDb, eventId: string | null, day: string): Promise<number> {
	const cashIds = (
		await db
			.select({ id: paymentTypes.id })
			.from(paymentTypes)
			.where(eq(paymentTypes.isCash, true))
			.all()
	).map((p) => p.id);
	if (cashIds.length === 0) return 0;
	const live = and(isNull(sales.voidedAt), inArray(sales.paymentTypeId, cashIds));
	if (eventId) {
		return (
			await db
				.select({ total: sales.totalCents })
				.from(sales)
				.where(and(live, eq(sales.eventId, eventId)))
				.all()
		).reduce((n, s) => n + s.total, 0);
	}
	const tz = (await getSettings(db))?.timezone ?? 'UTC';
	const { from, to } = rangeWindow({ from: day, to: day });
	return (
		await db
			.select({ total: sales.totalCents, at: sales.occurredAt })
			.from(sales)
			.where(
				and(live, isNull(sales.eventId), gte(sales.occurredAt, from), lt(sales.occurredAt, to))
			)
			.all()
	)
		.filter((s) => ymdOf(s.at, tz) === day)
		.reduce((n, s) => n + s.total, 0);
}

/** Started with, cash sales, expected, counted and over/short; unknowns are null, never 0. */
export async function tillFigures(
	db: CoreDb,
	eventId: string | null,
	day: string
): Promise<TillFigures> {
	const row = await rowOf(db, tillKey(eventId, day));
	const startCents = row?.startCents ?? null;
	const countedCents = row?.countedCents ?? null;
	const cash = await cashSalesCents(db, eventId, day);
	const expectedCents = startCents === null ? null : startCents + cash;
	return {
		startCents,
		cashSalesCents: cash,
		expectedCents,
		countedCents,
		overShortCents:
			expectedCents === null || countedCents === null ? null : countedCents - expectedCents,
		updatedAt: row?.updatedAt ?? null,
		updatedBy: row?.updatedBy ?? null
	};
}

/** For the selling screen: whether each of today's tills has its starting cash. No amounts. */
export async function tillStates(
	db: CoreDb,
	eventIds: string[],
	day: string
): Promise<{ key: string; started: boolean }[]> {
	const keys = [...eventIds.map((id) => tillKey(id, day)), tillKey(null, day)];
	const started = new Set(
		(
			await db
				.select({ key: tills.key, start: tills.startCents })
				.from(tills)
				.where(inArray(tills.key, keys))
				.all()
		)
			.filter((r) => r.start !== null)
			.map((r) => r.key)
	);
	return keys.map((key) => ({ key, started: started.has(key) }));
}

/**
 * A correction from the event's page or the booth report. Only the amounts given are written (a
 * null clears one); an amount left out stays as it is, so a count that synced after the page was
 * drawn isn't wiped, and a phone's earlier entry of the other amount can still land.
 */
export async function correctTill(
	db: CoreDb,
	input: {
		eventId: string | null;
		day: string;
		startCents?: number | null;
		countedCents?: number | null;
		userId: string | null;
		now: number;
	}
): Promise<void> {
	const { startCents, countedCents, now, ...rest } = input;
	await withTransaction(db, async (t) => {
		if (startCents !== undefined)
			await setTill(t, { ...rest, field: 'start', cents: startCents, at: now });
		if (countedCents !== undefined)
			await setTill(t, { ...rest, field: 'counted', cents: countedCents, at: now });
	});
}
