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
	stale: boolean
): boolean {
	if (!stale && loaded.some((t) => t.key === key && t.started)) return true;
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
