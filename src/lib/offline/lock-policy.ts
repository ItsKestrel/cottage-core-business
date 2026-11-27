/**
 * What the idle lock does when it comes due (spec §7.14: the full app locks after a period of
 * inactivity, and other pages' data is cleared from the screen when it does).
 * - 'lock': post to /lock (needs the server).
 * - 'defer': in Selling mode with no signal, wait and lock once back online, so selling stays usable.
 * - 'clear': anywhere else with no signal, leave the page for the offline page so its data is off
 *   the screen. The PIN is asked once back online, because the server session idles out too.
 */
export type LockAction = 'lock' | 'defer' | 'clear';

export function lockAction(s: {
	path: string;
	onLine: boolean;
	connection: 'unknown' | 'online' | 'offline' | 'signed-out';
}): LockAction {
	if (s.onLine && s.connection !== 'offline') return 'lock';
	return s.path === '/sell' || s.path.startsWith('/sell/') ? 'defer' : 'clear';
}
