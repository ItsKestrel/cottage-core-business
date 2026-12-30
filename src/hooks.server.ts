import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { noAccessError } from './lib/server/auth/no-access';
import {
	backendTarget,
	decideAccess,
	decodePath,
	isBackendPath,
	isSyncPath,
	isSyncPost
} from './lib/server/auth/access';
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
import { answerOutdatedTab } from './lib/backend/server/outdated-tab';
import { THEME_COOKIE, parseTheme } from './lib/theme';
import { makeReturnOf, unlockUrl } from './lib/return-to';
import { getSettings, hasOwner } from './lib/core/settings';
import { runExclusive } from './lib/core/db/lock';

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
	// The pages' backend endpoints are checked as the page they act for: its path is what every
	// decision below uses, and a redirect or refusal is answered as JSON by the endpoint.
	const backend = isBackendPath(event.url.pathname);
	const target = backend ? backendTarget(event.url) : event.url;
	if (target === null) error(400, 'Bad request');
	// Decide on the path SvelteKit routes by, so an encoded path can't dodge an area check.
	const path = decodePath(target.pathname);
	if (path === null) error(400, 'Bad request');
	// Connected devices sign in with a token each endpoint checks; a cookie opens nothing here.
	if (isSyncPath(path)) {
		event.locals.user = null;
		event.locals.session = null;
		return resolve(event);
	}
	const theme = parseTheme(event.cookies.get(THEME_COOKIE));
	// The database part runs one request at a time; resolve() below stays outside, so a page's
	// own fetches during rendering can't wait on it.
	const { found, owner } = await runExclusive(async () => {
		const db = getDb();
		const now = Date.now();
		const token = event.cookies.get(SESSION_COOKIE);
		const s = token ? await getSettings(db) : null;
		// Make pages (the baking area) have their own idle clock; every other path checks the main one.
		let found = token
			? await validateSessionToken(db, token, {
					now,
					autoLockMinutes: s?.autoLockMinutes ?? 5,
					bakingLockMinutes: s?.bakingLockMinutes ?? 60,
					area: isBakingPath(path) ? 'baking' : 'app',
					// Background syncing must never keep a session awake.
					passive: isSyncPost(path, event.request.method)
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
		return { found, owner: await hasOwner(db) };
	});
	event.locals.user = found?.user ?? null;
	event.locals.session = found?.session ?? null;

	const access = decideAccess({
		path,
		method: event.request.method,
		hasOwner: owner,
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
				? makeReturnOf(target.pathname, target.search)
				: null;
		const location = back ? unlockUrl(back) : access.to;
		if (backend) {
			event.locals.backendRefusal = { type: 'redirect', status: 303, location };
			return answer(event, resolve, found !== null, theme);
		}
		redirect(303, location);
	}
	if (access.kind === 'forbidden' && backend) {
		const { message, ...rest } = noAccessError(path, found?.user.areas ?? []);
		event.locals.backendRefusal = {
			type: 'error',
			status: 403,
			error: { ...rest, status: 403, message }
		};
		return answer(event, resolve, found !== null, theme);
	}
	if (access.kind === 'forbidden') {
		const areas = found?.user.areas ?? [];
		// A page opened in the browser is drawn by SvelteKit's error page, through /no-access.
		const page = isPageRequest(event)
			? await event.fetch(`/no-access?path=${encodeURIComponent(path)}`)
			: null;
		if (page?.status === 403)
			return new Response(page.body, {
				status: 403,
				headers: {
					'Content-Type': page.headers.get('content-type') ?? 'text/html; charset=utf-8',
					'Cache-Control': 'no-store'
				}
			});
		const { message, ...rest } = noAccessError(path, areas);
		error(403, message, rest);
	}

	const outdated = await answerOutdatedTab(event, resolve);
	if (outdated) return outdated;

	return answer(event, resolve, found !== null, theme);
};

async function answer(
	event: RequestEvent,
	resolve: Parameters<Handle>[0]['resolve'],
	signedIn: boolean,
	theme: string
) {
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('%theme%', theme)
	});
	if (signedIn) response.headers.set('Cache-Control', 'no-store');
	return response;
}
