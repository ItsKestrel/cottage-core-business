// Words for orders, shared by the server and the order pages. No server imports.

export type OrderStatusName =
	'new' | 'confirmed' | 'prepping' | 'ready' | 'picked_up' | 'cancelled';

export const STATUS_TEXT: Record<OrderStatusName, string> = {
	new: 'New',
	confirmed: 'Confirmed',
	prepping: 'Prepping',
	ready: 'Ready',
	picked_up: 'Picked up',
	cancelled: 'Cancelled'
};

/** "14:00" as "2:00 PM". */
export function timeText(hhmm: string): string {
	const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
	if (!m) return hhmm;
	const h = Number(m[1]);
	return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A YYYY-MM-DD date as "Sat Dec 13", for lists. */
export function shortDay(ymd: string, locale = 'en-US'): string {
	return dayText(ymd, locale).replace(',', '');
}

/** A YYYY-MM-DD date as "Sat, Dec 13". */
export function dayText(ymd: string, locale = 'en-US'): string {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
	return new Intl.DateTimeFormat(locale, {
		timeZone: 'UTC',
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	}).format(new Date(`${ymd}T12:00:00Z`));
}

/** "Sat, Dec 13 · 2:00 PM · Pickup"; the time is left out when there is none. */
export function dueText(o: {
	dueDate: string;
	dueTime?: string | null;
	fulfilment: 'pickup' | 'delivery';
}): string {
	return [
		dayText(o.dueDate),
		o.dueTime ? timeText(o.dueTime) : null,
		o.fulfilment === 'delivery' ? 'Delivery' : 'Pickup'
	]
		.filter(Boolean)
		.join(' · ');
}

const dayNumber = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / 86_400_000;

/** How far the due date is from today: "today", "tomorrow", "in 10 days", "3 days ago". */
export function daysAway(due: string, today: string): string {
	const n = Math.round(dayNumber(due) - dayNumber(today));
	if (!Number.isFinite(n)) return '';
	if (n === 0) return 'today';
	if (n === 1) return 'tomorrow';
	if (n === -1) return 'yesterday';
	return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th". */
export function ordinal(n: number): string {
	const teen = n % 100 >= 11 && n % 100 <= 13;
	const end = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10];
	return `${n}${end ?? 'th'}`;
}

/** An order's balance: "$5.00 due", "Paid" or "Overpaid $15.00". */
export function balanceText(cents: number, money: (cents: number) => string): string {
	if (cents > 0) return `${money(cents)} due`;
	if (cents < 0) return `Overpaid ${money(-cents)}`;
	return 'Paid';
}
