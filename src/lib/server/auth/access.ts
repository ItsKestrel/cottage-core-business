import { areaOfPath, can, isOpenPath, isSellingOnly, landingPath, type Area } from '../../areas';

export type Access = { kind: 'allow' } | { kind: 'redirect'; to: string } | { kind: 'forbidden' };

const ALLOW: Access = { kind: 'allow' };
const redirect = (to: string): Access => ({ kind: 'redirect', to });

const is = (path: string, base: string) => path === base || path.startsWith(base + '/');

/** The device's background sync: allowed while locked, so the queue drains before the PIN. */
export const isSyncPost = (path: string, method: string) =>
	path === '/sell/sync' && method === 'POST';

/** Where connected devices sync. */
export const isSyncPath = (path: string) => is(path, '/sync');

/**
 * The pathname as SvelteKit decodes it to match a route (its `decode_pathname`): access must be
 * decided on the same path, or `/%65xpenses` would slip past the Expenses check. Null when malformed.
 */
export function decodePath(pathname: string): string | null {
	try {
		return pathname.split('%25').map(decodeURI).join('%25');
	} catch {
		return null;
	}
}

/** The pages' backend endpoints. Each acts for the page named in its `url` parameter. */
export const isBackendPath = (pathname: string) =>
	pathname === '/api/load' || pathname === '/api/action';

/**
 * The page a backend request acts for: its `url` parameter, a path and search on this site.
 * Null when it is missing or points anywhere else.
 */
export function backendTarget(url: URL): URL | null {
	const raw = url.searchParams.get('url');
	if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
	try {
		const target = new URL(raw, url.origin);
		return target.origin === url.origin ? target : null;
	} catch {
		return null;
	}
}

export function decideAccess(input: {
	/** Decoded, see decodePath. */
	path: string;
	method: string;
	/** Any user exists, so setup is done. */
	hasOwner: boolean;
	user: { areas: Area[]; hasPin: boolean } | null;
	locked: boolean;
	/** The session is in Selling mode (a user opened /sell and has not exited with the PIN). */
	selling: boolean;
}): Access {
	const { path, method, hasOwner, user, locked } = input;

	// A user who lost Selling can't be held in Selling mode: /sell/exit is forbidden to them.
	const selling = input.selling && !!user && can(user.areas, 'selling');

	if (is(path, '/health')) return ALLOW;
	// The install manifest: public, so the browser can fetch it before sign-in.
	if (path === '/manifest.webmanifest') return ALLOW;

	if (!hasOwner) return is(path, '/setup') ? ALLOW : redirect('/setup');
	if (is(path, '/setup')) return redirect(user ? '/' : '/login');

	if (is(path, '/login')) {
		if (!user) return ALLOW;
		return redirect(landingPath(user.areas));
	}
	if (!user) return redirect('/login');

	if (is(path, '/logout')) return ALLOW;

	// Only a user who can sell has a sync queue to drain.
	if (locked)
		return is(path, '/unlock') || (isSyncPost(path, method) && can(user.areas, 'selling'))
			? ALLOW
			: redirect('/unlock');
	// Before the PIN gate: a user still setting a PIN must not be bounced by the ping.
	if (is(path, '/keepalive')) return ALLOW;
	if (!user.hasPin) return is(path, '/account/pin') ? ALLOW : redirect('/account/pin');

	// A Selling-only user stays on /sell: there is nothing else for them.
	if (isSellingOnly(user.areas)) {
		if (
			is(path, '/sell') ||
			is(path, '/lock') ||
			is(path, '/unlock') ||
			is(path, '/account/pin') ||
			is(path, '/account/password') ||
			is(path, '/no-access')
		)
			return ALLOW;
		if (path === '/') return redirect('/sell');
		return { kind: 'forbidden' };
	}
	// Selling mode keeps the device on /sell until the PIN is given at /sell/exit.
	if (
		selling &&
		!(is(path, '/sell') || is(path, '/lock') || is(path, '/unlock') || is(path, '/logout'))
	)
		return redirect(`/sell/exit?to=${encodeURIComponent(path)}`);
	const area = areaOfPath(path);
	if (area) return can(user.areas, area) ? ALLOW : { kind: 'forbidden' };
	// Fail closed: a path in no area and not open (an unknown page, `//expenses`) is refused.
	return isOpenPath(path) ? ALLOW : { kind: 'forbidden' };
}

export function cookieSecure(url: URL, allowInsecureHttp: boolean): boolean {
	if (url.protocol !== 'http:') return true;
	if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return false;
	return !allowInsecureHttp;
}
