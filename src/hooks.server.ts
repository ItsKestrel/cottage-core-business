import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { noAccessError } from './lib/server/auth/no-access';
import { decideAccess, isSyncPost } from './lib/server/auth/access';
import { clearSessionCookie, setSessionCookie } from './lib/server/auth/cookies';
import {
	SESSION_COOKIE,
	invalidateSession,
	isBakingPath,
	validateSessionToken
} from './lib/server/auth/session';
import { isRestoring } from './lib/server/backup/flags';
import { startScheduler } from './lib/server/backup/schedule';
import { getDb } from './lib/server/db';
import { THEME_COOKIE, parseTheme } from './lib/theme';
import { makeReturnOf, unlockUrl } from './lib/return-to';
import { getSettings, hasOwner } from './lib/server/settings';

// SvelteKit runs this once when the server starts.
export const init: ServerInit = () => startScheduler();

/** A browser opening a page: not a data request, form post or script fetch. */
const isPageRequest = (event: RequestEvent) =>
	typeof event.fetch === 'function' &&
	event.request.method === 'GET' &&
	!event.isDataRequest &&
	(event.request.headers.get('accept') ?? '').includes('text/html');

export const handle: Handle = async ({ event, resolve }) => {
	// The database is closed or being swapped during a restore: answer before touching it.
	if (isRestoring() && event.url.pathname !== '/health')
		return new Response('Restoring a backup, try again in a moment', {
			status: 503,
			headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' }
		});
	const db = getDb();
	const theme = parseTheme(event.cookies.get(THEME_COOKIE));
	const now = Date.now();
	const token = event.cookies.get(SESSION_COOKIE);
	const s = token ? getSettings(db) : null;
	// Make pages (the baking area) have their own idle clock; every other path checks the main one.
	let found = token
		? validateSessionToken(db, token, {
				now,
				autoLockMinutes: s?.autoLockMinutes ?? 5,
				bakingLockMinutes: s?.bakingLockMinutes ?? 60,
				area: isBakingPath(event.url.pathname) ? 'baking' : 'app',
				// Background syncing must never keep a session awake.
				passive: isSyncPost(event.url.pathname, event.request.method)
			})
		: null;
	// A locked session with no PIN could never be unlocked: sign it out instead.
	if (token && found?.session.locked && !found.user.hasPin) {
		invalidateSession(db, found.session.id);
		found = null;
	}
	if (token && !found) clearSessionCookie(event.cookies);
	// Sliding renewal: the browser's cookie must carry the extended expiry too.
	if (token && found?.renewed)
		setSessionCookie(event.cookies, event.url, token, found.session.expiresAt);
	event.locals.user = found?.user ?? null;
	event.locals.session = found?.session ?? null;

	const access = decideAccess({
		path: event.url.pathname,
		method: event.request.method,
		hasOwner: hasOwner(db),
		user: found ? { areas: found.user.areas, hasPin: found.user.hasPin } : null,
		locked: found?.session.locked ?? false,
		selling: found?.session.selling ?? false
	});
	// Throw (not return) so SvelteKit writes cookie changes and turns redirects into
	// action_json_redirect for enhanced form posts. A 303 is not cacheable, so no-store
	// is not needed here (setHeaders only applies to resolved responses).
	if (access.kind === 'redirect') {
		// A locked GET of a Make page comes back to it after unlocking.
		const back =
			access.to === '/unlock' && event.request.method === 'GET'
				? makeReturnOf(event.url.pathname, event.url.search)
				: null;
		redirect(303, back ? unlockUrl(back) : access.to);
	}
	if (access.kind === 'forbidden' && found) {
		// A page opened in the browser is drawn by SvelteKit's error page, through /no-access.
		const page = isPageRequest(event)
			? await event.fetch(`/no-access?path=${encodeURIComponent(event.url.pathname)}`)
			: null;
		if (page?.status === 403)
			return new Response(page.body, {
				status: 403,
				headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }
			});
		const { message, ...rest } = noAccessError(event.url.pathname, found.user.areas);
		error(403, message, rest);
	}

	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('%theme%', theme)
	});
	if (found) response.headers.set('Cache-Control', 'no-store');
	return response;
};
