export function businessDate(
	now: Date,
	timeZone: string
): { year: number; month: number; day: number } {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: 'numeric',
		day: 'numeric'
	}).formatToParts(now);
	const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
	return { year: get('year'), month: get('month'), day: get('day') };
}

export function monthLabel(now: Date, timeZone: string, locale?: string): string {
	return new Intl.DateTimeFormat(locale, { timeZone, month: 'long', year: 'numeric' }).format(now);
}

/** Coarse "time ago" text. Compute on the server so SSR and the browser agree. */
export function relativeTime(then: number, now: number): string {
	const minutes = Math.floor((now - then) / 60_000);
	if (minutes < 1) return 'just now';
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} h ago`;
	const days = Math.floor(hours / 24);
	return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/** UTC ms for local noon on a calendar date in the given time zone (avoids midnight/DST edges). */
export function localNoonUtc(year: number, month: number, day: number, timeZone: string): number {
	const guess = Date.UTC(year, month - 1, day, 12);
	const p = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric'
	}).formatToParts(new Date(guess));
	const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
	const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
	return guess - (asUtc - guess);
}

/** A stored YYYY-MM-DD calendar date as text, e.g. "Mar 3, 2026". */
export function ymdText(ymd: string, locale = 'en-US'): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: 'UTC',
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	}).format(new Date(`${ymd}T12:00:00Z`));
}

/** Today's calendar date (YYYY-MM-DD) in the business time zone, as a date input takes it. */
export function todayYmd(timeZone: string, now = new Date()): string {
	const d = businessDate(now, timeZone);
	return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}
