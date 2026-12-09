import type { CoreDb } from '../db/types';
import { ValidationError } from '../errors';
import { getSettings } from '../settings';
import { businessDate } from '../../dates';

export const weekdayText = (ms: number, timeZone: string) =>
	new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(new Date(ms));

/** "Wed, Nov 25" in the business time zone. */
export function dayText(ms: number, timeZone: string) {
	return new Intl.DateTimeFormat('en-US', {
		timeZone,
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	}).format(new Date(ms));
}

/**
 * When a follow-up record may be dated. Its business day may not be before its source's; on the
 * same day it is kept just after the source (a backdated day is noon, the source may be later),
 * so the ledger always reads the source, then what followed.
 */
export async function notBeforeDay(
	db: CoreDb,
	sourceAt: number,
	at: number,
	message: string
): Promise<number> {
	const timeZone = (await getSettings(db))?.timezone ?? 'UTC';
	const day = (ms: number) => {
		const d = businessDate(new Date(ms), timeZone);
		return d.year * 10000 + d.month * 100 + d.day;
	};
	if (day(at) < day(sourceAt)) throw new ValidationError({ occurredAt: message });
	return Math.max(at, sourceAt + 1);
}
