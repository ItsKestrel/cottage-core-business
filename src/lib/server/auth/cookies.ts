import type { Cookies } from '@sveltejs/kit';
import { ALLOW_INSECURE_HTTP } from '$app/env/private';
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
