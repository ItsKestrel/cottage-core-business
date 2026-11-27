import { todayYmd } from '../../lib/dates';
import { pendingSalesOn } from '../../lib/offline/estimate';
import type { QueueEntry } from '../../lib/offline/queue';
import { seller } from '../../lib/offline/seller.svelte';

/**
 * Ops that reached the server since the selling screen's data last loaded. That data doesn't
 * show them yet, so they still count until it reloads: the tiles and the count don't flick back.
 * The selling screen fills and clears this.
 */
export const landed = $state<{ entries: QueueEntry[] }>({ entries: [] });

/** What the screen's estimates read: the device queue, plus ops the loaded data may not show. */
export const shownEntries = (): QueueEntry[] => [...seller.entries, ...landed.entries];

/**
 * Today's sales as this device sees them: the server's count plus the device's own not yet in it.
 * Cached data from another day (`stale`) has no count of its own for today.
 */
export function todaySales(d: { todayCount: number; timezone: string }, stale: boolean): number {
	const deviceToday = todayYmd(d.timezone, new Date());
	return (stale ? 0 : d.todayCount) + pendingSalesOn(shownEntries(), d.timezone, deviceToday);
}
