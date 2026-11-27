import { todayYmd } from '../../lib/dates';
import { pickEvent, type StoredPick, type TodayEvent } from '../../lib/event-pick';

const KEY = 'sell-event';

/** Read on the device only (never during SSR), and only when it has the shape we wrote. */
export function storedPick(): StoredPick | null {
	try {
		if (typeof localStorage === 'undefined') return null;
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
		return v && typeof v.day === 'string' && typeof v.id === 'string' ? v : null;
	} catch {
		return null;
	}
}

/** The device's pick, shared by the top bar and the selling screen. Filled on the device only. */
export const sellEvent = $state<{ pick: StoredPick | null; ready: boolean }>({
	pick: null,
	ready: false
});

/** Reads what was saved on this device; call from onMount. */
export function loadPick() {
	sellEvent.pick = storedPick();
	sellEvent.ready = true;
}

/**
 * Today's event as this device sees it. Cached data from another day (the load's `today` is
 * not the device's today) gives no events, so yesterday's event is never used. The question is
 * only asked once the device's saved pick has been read.
 */
export function currentEvent(d: { events: TodayEvent[]; today: string; timezone: string }) {
	const deviceToday = todayYmd(d.timezone, new Date());
	const stale = deviceToday !== d.today;
	const events = stale ? [] : d.events;
	const { event, needsChoice } = pickEvent(events, sellEvent.pick, deviceToday);
	return { events, event, needsChoice: needsChoice && sellEvent.ready, stale };
}

/** Keeps the choice for the business day `today`. If storage is blocked it still holds for now. */
export function choose(id: string, today: string) {
	sellEvent.pick = { day: today, id };
	try {
		localStorage.setItem(KEY, JSON.stringify({ day: today, id }));
	} catch {
		/* private window or blocked storage: the pick lasts until the page is closed */
	}
}
