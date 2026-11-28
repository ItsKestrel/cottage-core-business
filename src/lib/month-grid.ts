// Month grids for the calendar and the due date picker. Weeks start on Sunday. No server imports.

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Whether `s` is a YYYY-MM month. */
export const isMonth = (s: string | null | undefined): s is string => !!s && MONTH.test(s);

const ymd = (d: Date) => d.toISOString().slice(0, 10);

function first(month: string): Date {
	const [y, m] = month.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, 1));
}

/** Every date shown on the month's grid: from the Sunday on or before the 1st to the Saturday on or after the last day. */
export function monthGrid(month: string): string[] {
	const start = first(month);
	const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
	const from = new Date(start.getTime() - start.getUTCDay() * 86_400_000);
	const to = new Date(end.getTime() + (6 - end.getUTCDay()) * 86_400_000);
	const out: string[] = [];
	for (let t = from.getTime(); t <= to.getTime(); t += 86_400_000) out.push(ymd(new Date(t)));
	return out;
}

/** The month `n` months after (or before, when negative) `month`. */
export function shiftMonth(month: string, n: number): string {
	const d = first(month);
	return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))).slice(0, 7);
}

/** "2026-12" as "December 2026". */
export function monthTitle(month: string, locale = 'en-US'): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: 'UTC',
		month: 'long',
		year: 'numeric'
	}).format(first(month));
}

/** The day of the month of a YYYY-MM-DD date. */
export const dayOfMonth = (date: string) => Number(date.slice(8, 10));

/** The date `n` days after `date` (before it when negative). */
export function addDays(date: string, n: number): string {
	return ymd(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000));
}
