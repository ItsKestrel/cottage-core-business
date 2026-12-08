import type { QueueEntry } from './queue';

/** The till a sale here goes to: the event's, or the day's with no event. Same as the server's key. */
export function deviceTillKey(event: { id: string } | null, deviceToday: string): string {
	return event ? `event:${event.id}` : `day:${deviceToday}`;
}

/**
 * Whether the till has its starting cash, as this device sees it: the loaded data says so (unless
 * it is another day's), or a starting cash entered here is still waiting to sync.
 */
export function tillStarted(
	key: string,
	loaded: { key: string; started: boolean }[],
	entries: QueueEntry[],
	stale: boolean,
	/** Tills started on this device today (`rememberedTills`). */
	remembered: readonly string[] = []
): boolean {
	if (!stale && loaded.some((t) => t.key === key && t.started)) return true;
	if (remembered.includes(key)) return true;
	return entries.some(
		(e) =>
			e.state === 'pending' &&
			e.op.kind === 'till' &&
			e.op.field === 'start' &&
			(e.op.eventId ? `event:${e.op.eventId}` : `day:${e.op.day}`) === key
	);
}

/**
 * Ask for the starting cash only with an event, between sales, once per visit to the selling
 * screen (Skip holds until it is next opened), and never from another day's data.
 */
export function shouldAskStart(a: {
	key: string;
	hasEvent: boolean;
	started: boolean;
	skipped: ReadonlySet<string>;
	cartEmpty: boolean;
	choosing: boolean;
	stale: boolean;
}): boolean {
	return (
		a.hasEvent && !a.started && !a.skipped.has(a.key) && a.cartEmpty && !a.choosing && !a.stale
	);
}

type KeyStore = Pick<Storage, 'getItem' | 'setItem'>;
const STARTED_KEY = 'sell-tills-started';
const browserStore = (): KeyStore | null =>
	typeof localStorage === 'undefined' ? null : localStorage;

/**
 * Remembers that this device gave the till its starting cash today. The data that reloads after
 * the entry syncs may be an older cached copy that still says unstarted, and by then the entry has
 * left the queue: this keeps the question from coming back. Other days' keys are dropped.
 */
export function rememberTillStart(key: string, day: string, store = browserStore()): void {
	if (!store) return;
	try {
		const keys = [...new Set([...rememberedTills(day, store), key])];
		store.setItem(STARTED_KEY, JSON.stringify({ day, keys }));
	} catch {
		/* blocked storage: the queue and the next fresh data still say started */
	}
}

/** The tills this device started on `day`. */
export function rememberedTills(day: string, store = browserStore()): string[] {
	try {
		const v = JSON.parse(store?.getItem(STARTED_KEY) ?? 'null');
		if (!v || v.day !== day || !Array.isArray(v.keys)) return [];
		return v.keys.filter((k: unknown): k is string => typeof k === 'string');
	} catch {
		return [];
	}
}
