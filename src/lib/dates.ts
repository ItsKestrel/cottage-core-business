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
