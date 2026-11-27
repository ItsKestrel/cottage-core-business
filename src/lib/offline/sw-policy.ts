/**
 * The service worker's decisions, kept pure so they can be unit-tested.
 * Only Selling mode is cached on the device: no reports, costs or other records.
 */

export type Route = 'asset' | 'sell-page' | 'sell-data' | 'navigate' | 'pass';

export const APP_PREFIX = 'app-';
export const SELL_PREFIX = 'sell-';

export function routeOf(
	url: URL,
	req: { method: string; mode: string },
	origin: string,
	assets: Set<string>
): Route {
	if (req.method !== 'GET' || url.origin !== origin) return 'pass';
	if (assets.has(url.pathname)) return 'asset';
	if (url.pathname === '/sell' && req.mode === 'navigate') return 'sell-page';
	if (url.pathname === '/sell/__data.json') return 'sell-data';
	if (req.mode === 'navigate') return 'navigate';
	return 'pass';
}

/** True only for SvelteKit's `{ type: 'data' }`: never a redirect (status 200) or an error. */
export function dataIsCacheable(json: unknown): boolean {
	return typeof json === 'object' && json !== null && (json as { type?: unknown }).type === 'data';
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
