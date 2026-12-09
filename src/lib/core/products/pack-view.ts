import type { CoreDb } from '../db/types';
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

export async function readyRow(
	db: CoreDb,
	r: { itemId: string; itemName: string; lots: LotView[] },
	timeZone: string
): Promise<ReadyRow> {
	const base = r.lots.reduce((s, l) => s + l.remainingBase, 0);
	const label = r.lots[0]?.unitLabel ?? 'each';
	const amountText = MEASURED.has(label)
		? shownText(base, await shownUnit(db, r.itemId, label))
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
