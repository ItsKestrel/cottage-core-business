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
