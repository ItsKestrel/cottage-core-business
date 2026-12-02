import type { TaxSetup } from './sale-math';

/** `menu`: the menu's product ids in order; empty when it has none (or was started on a device). */
export type TodayEvent = { id: string; name: string; tax: TaxSetup; menu: string[] };
/** What the device remembers: the business day it was chosen on, and an event id or `none`. */
export type StoredPick = { day: string; id: string };

/**
 * Which event today's sales belong to. One event today is the one, unless the person chose
 * `none`. With several, the first visit asks. A pick from another day, or naming an event that
 * isn't today's (an archived one), is ignored.
 */
export function pickEvent(
	events: TodayEvent[],
	stored: StoredPick | null,
	today: string
): { event: TodayEvent | null; needsChoice: boolean } {
	if (stored && stored.day === today) {
		if (stored.id === 'none') return { event: null, needsChoice: false };
		const chosen = events.find((e) => e.id === stored.id);
		if (chosen) return { event: chosen, needsChoice: false };
	}
	if (events.length === 1) return { event: events[0], needsChoice: false };
	return { event: null, needsChoice: events.length > 1 };
}
