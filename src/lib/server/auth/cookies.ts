import type { Cookies } from '@sveltejs/kit';
import { ALLOW_INSECURE_HTTP } from '$app/env/private';
import { decodeFlash } from '../../backend/flash';
import { cookieSecure } from './access';
import { SESSION_COOKIE } from './session';

export function setSessionCookie(cookies: Cookies, url: URL, token: string, expiresAt: number) {
	cookies.set(SESSION_COOKIE, token, {
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		secure: cookieSecure(url, ALLOW_INSECURE_HTTP),
		expires: new Date(expiresAt)
	});
}

export function clearSessionCookie(cookies: Cookies) {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** A short-lived note for the next page under `path`, such as a save's warnings for its toast. */
export function setFlashCookie(
	cookies: Cookies,
	url: URL,
	name: string,
	value: string,
	path: string
) {
	cookies.set(name, value, {
		httpOnly: true,
		sameSite: 'lax',
		path,
		secure: cookieSecure(url, ALLOW_INSECURE_HTTP),
		maxAge: 300
	});
}

/**
 * The note a backend action left with `flash.set`, once: its value when the page at `pathname` is
 * under the path it was set for. A note for another part of the app stays for its own page, and
 * an unreadable one is dropped. The cookie covers the whole site, so it is deleted at `/`.
 */
export function takeFlashCookie(cookies: Cookies, name: string, pathname: string) {
	const raw = cookies.get(name);
	if (raw === undefined) return undefined;
	const flash = decodeFlash(raw, pathname);
	if (flash === 'elsewhere') return undefined;
	cookies.delete(name, { path: '/' });
	return flash?.value;
}
