/**
 * The service worker's decisions, kept pure so they can be unit-tested.
 * Only Selling mode is cached on the device: no reports, costs or other records.
 */

export type Route =
	'asset' | 'sell-page' | 'sell-data' | 'old-sell-data' | 'login-data' | 'navigate' | 'pass';

/** The backend loads /sell runs: its layout's and its own. Their answers are kept on the device. */
const SELL_LOADS = new Set(['page:/sell', 'layout:/sell']);

export const APP_PREFIX = 'app-';
export const SELL_PREFIX = 'sell-';

export function routeOf(
	url: URL,
	req: { method: string; mode: string },
	origin: string,
	assets: Set<string>
): Route {
	if (req.method !== 'GET' || url.origin !== origin) return 'pass';
	// Hashed files never change. An old cached /sell (an update that activated offline) needs
	// the old version's files, which only that version's cache holds.
	if (assets.has(url.pathname) || url.pathname.startsWith('/_app/immutable/')) return 'asset';
	if (url.pathname === '/sell' && req.mode === 'navigate') return 'sell-page';
	if (url.pathname === '/api/load' && SELL_LOADS.has(url.searchParams.get('key') ?? ''))
		return 'sell-data';
	// An older version's /sell (an update that activated offline) still asks for its data here.
	if (url.pathname === '/sell/__data.json') return 'old-sell-data';
	// The client router reaching /login (a remote sign-out or an expired session).
	if (url.pathname === '/login/__data.json') return 'login-data';
	if (req.mode === 'navigate') return 'navigate';
	return 'pass';
}

/**
 * Where a /sell load's answer is kept: its key alone. The rest of the query (the page's URL, its
 * params, whether it's a data request) can differ between asking and asking again, and the answer
 * is the same for all of them, so the copy is found however it's asked for.
 */
export function sellDataKey(url: URL): string {
	return `/api/load?${new URLSearchParams({ key: url.searchParams.get('key') ?? '' })}`;
}

/** True only for a `{ type: 'data' }` answer: never a redirect (status 200) or an error. */
export function dataIsCacheable(json: unknown): boolean {
	return typeof json === 'object' && json !== null && (json as { type?: unknown }).type === 'data';
}

/** The installed app's start page: offline, it can go to the selling screen instead. */
export function offlineStart(url: URL): boolean {
	return url.pathname === '/';
}

/** Landing on /login means signed out (by hand, remotely, or an expired session). */
export function isLoginPage(url: URL): boolean {
	return url.pathname === '/login';
}

/**
 * Old versions' caches, but only once the new version holds /sell: an update that
 * activates with no signal must still be able to serve the selling screen.
 */
export function cachesToDelete(names: string[], version: string, newHasSell: boolean): string[] {
	if (!newHasSell) return [];
	const keep = new Set([APP_PREFIX + version, SELL_PREFIX + version]);
	return names.filter(
		(n) => (n.startsWith(APP_PREFIX) || n.startsWith(SELL_PREFIX)) && !keep.has(n)
	);
}

/** How long /sell and its data wait on the network before a cached copy is served. */
export const SELL_TIMEOUT_MS = 4000;

/**
 * Network-first for Selling mode, but a weak signal or a failing server never blocks a sale:
 * a timeout, a network error or a 5xx answers from the cache when it holds a copy. Good answers,
 * redirects (an opaqueredirect has status 0) and 4xx pass through as they come.
 */
export function useCachedInstead(
	outcome: 'timeout' | 'error' | { status: number },
	hasCached: boolean
): boolean {
	if (!hasCached) return false;
	if (outcome === 'timeout' || outcome === 'error') return true;
	return outcome.status >= 500;
}
