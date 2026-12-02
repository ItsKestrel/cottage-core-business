import { todayYmd } from '../../lib/dates';
import { pickEvent, type StoredPick, type TodayEvent } from '../../lib/event-pick';
import { localEvents } from '../../lib/offline/local-events';
import type { QueueEntry } from '../../lib/offline/queue';
import type { TaxSetup } from '../../lib/sale-math';

const KEY = 'sell-event';
const STARTED_KEY = 'sell-started';

/** An event started on this device: kept apart from the queue, so it outlives its op. */
export type StartedEvent = { day: string; id: string; name: string };

function storedStarted(): StartedEvent[] {
	try {
		if (typeof localStorage === 'undefined') return [];
		const v = JSON.parse(localStorage.getItem(STARTED_KEY) ?? '[]');
		if (!Array.isArray(v)) return [];
		return v.filter(
			(e): e is StartedEvent =>
				!!e && typeof e.day === 'string' && typeof e.id === 'string' && typeof e.name === 'string'
		);
	} catch {
		return [];
	}
}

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
export const sellEvent = $state<{
	pick: StoredPick | null;
	started: StartedEvent[];
	ready: boolean;
}>({
	pick: null,
	started: [],
	ready: false
});

/** Reads what was saved on this device; call from onMount. */
export function loadPick() {
	sellEvent.pick = storedPick();
	// Other days' started events are ignored by currentEvent and pruned by the next one started.
	sellEvent.started = storedStarted();
	sellEvent.ready = true;
}

/**
 * Remembers an event started here for its day. The data that reloads after it syncs may be an
 * older cached copy without it, and by then its op has left the queue: this keeps the pick.
 */
export function rememberStarted(e: StartedEvent) {
	sellEvent.started = [...sellEvent.started.filter((s) => s.day === e.day), e];
	try {
		localStorage.setItem(STARTED_KEY, JSON.stringify(sellEvent.started));
	} catch {
		/* blocked storage: it holds until the page is closed */
	}
}

/**
 * Today's event as this device sees it. Cached data from another day (the load's `today` is
 * not the device's today) gives no events, so yesterday's event is never used. Events started
 * on this device and still in `entries` join them, once each, so a pick of one holds before and
 * after it syncs. The question is only asked once the device's saved pick has been read.
 */
export function currentEvent(
	d: { events: TodayEvent[]; today: string; timezone: string; defaultTax: TaxSetup },
	entries: QueueEntry[]
) {
	const deviceToday = todayYmd(d.timezone, new Date());
	const stale = deviceToday !== d.today;
	const loaded = stale ? [] : d.events;
	const seen = new Set(loaded.map((e) => e.id));
	const events = [...loaded];
	for (const e of localEvents(entries, d.defaultTax, deviceToday)) {
		if (seen.has(e.id)) continue;
		seen.add(e.id);
		events.push(e);
	}
	for (const e of sellEvent.started) {
		if (e.day !== deviceToday || seen.has(e.id)) continue;
		seen.add(e.id);
		events.push({ id: e.id, name: e.name, tax: d.defaultTax, menu: [] });
	}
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
