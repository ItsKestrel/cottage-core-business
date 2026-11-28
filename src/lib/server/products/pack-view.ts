import type { Cookies } from '@sveltejs/kit';
import type { AppDb } from '../db';
import { shownUnit } from '../kitchen/make-view';
import type { LotView } from '../kitchen/lots';
import { amountNumber, shownText } from '../../lot-amount';

// What the Package pages are built from. Every shape here is built field by field and carries
// no money: never spread a lot, pack or product into one.

/** Carries a pack's toast and warnings to the Package page it redirects to. */
export const PACK_FLASH_COOKIE = 'package-flash';

/** Carries the toast of a pack made for an order to the order page it redirects to. */
export const ORDER_FLASH_COOKIE = 'order-flash';

export type PackFlash = { message: string; warnings: string[] };

/** The flash a pack left, once: it's deleted as it's read. Null when there's none or it isn't ours. */
export const takePackFlash = (cookies: Cookies) =>
	takeFlash(cookies, PACK_FLASH_COOKIE, '/package');

/** Same, for a pack made for an order: read by the order page. */
export const takeOrderFlash = (cookies: Cookies) =>
	takeFlash(cookies, ORDER_FLASH_COOKIE, '/orders');

function takeFlash(cookies: Cookies, name: string, path: string): PackFlash | null {
	const raw = cookies.get(name);
	if (raw === undefined) return null;
	cookies.delete(name, { path });
	try {
		const v: unknown = JSON.parse(raw);
		if (!v || typeof v !== 'object') return null;
		const { message, warnings } = v as Record<string, unknown>;
		if (typeof message !== 'string') return null;
		return {
			message: message.slice(0, 200),
			warnings: Array.isArray(warnings)
				? warnings.filter((w): w is string => typeof w === 'string').slice(0, 10)
				: []
		};
	} catch {
		return null;
	}
}

const PLACES: Record<LotView['location'], string> = {
	pantry: 'Pantry',
	fridge: 'Fridge',
	freezer: 'Freezer'
};
const MEASURED = new Set(['batch', 'g', 'ml']);

/** "Nov 25" in the business time zone. */
const monthDay = (ms: number, timeZone: string) =>
	new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(
		new Date(ms)
	);

export type ReadyRow = {
	itemId: string;
	itemName: string;
	/** "36" for counted goods (the name says what they are), "1.5 kg" or "2 batches" otherwise. */
	amountText: string;
	/** "Made Nov 25 · Pantry", every day and place its lots are from, oldest first. */
	detailText: string;
};

export function readyRow(
	db: AppDb,
	r: { itemId: string; itemName: string; lots: LotView[] },
	timeZone: string
): ReadyRow {
	const base = r.lots.reduce((s, l) => s + l.remainingBase, 0);
	const label = r.lots[0]?.unitLabel ?? 'each';
	const amountText = MEASURED.has(label)
		? shownText(base, shownUnit(db, r.itemId, label))
		: amountNumber(base, label);
	const days = [...new Set(r.lots.map((l) => monthDay(l.occurredAt, timeZone)))];
	const places = [...new Set(r.lots.map((l) => PLACES[l.location]))];
	const dayText = days.length > 3 ? `${days[0]} - ${days[days.length - 1]}` : days.join(', ');
	return {
		itemId: r.itemId,
		itemName: r.itemName,
		amountText,
		detailText: `Made ${dayText} · ${places.join(', ')}`
	};
}
