import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { enterSelling } from '../../server/auth/session';
import { setFlashCookie } from '../../server/auth/cookies';
import { getDb } from '../../server/db';
import { serverFiles } from '../../server/files';
import type { BackendEvent, Flash } from '../types';

/**
 * A flash kept in a cookie. The cookie covers the whole site, as the browser must send it to
 * /api/load as well as to the page; only the page that takes it by name reads it.
 */
function cookieFlash(cookies: Cookies, url: URL): Flash {
	return {
		set: (name, value) => setFlashCookie(cookies, url, name, value, '/'),
		take(name) {
			const v = cookies.get(name);
			if (v !== undefined) cookies.delete(name, { path: '/' });
			return v;
		}
	};
}

/** The backend event for a request to /api/load or /api/action, acting for the page at `target`. */
export function backendEvent(
	event: RequestEvent,
	routeId: string,
	params: Record<string, string>,
	target: URL,
	isDataRequest: boolean
): BackendEvent {
	const db = getDb();
	const { locals } = event;
	return {
		db,
		files: serverFiles(),
		url: target,
		params,
		routeId,
		user: locals.user,
		isDataRequest,
		flash: cookieFlash(event.cookies, event.url),
		selling: {
			get active() {
				return !!locals.session?.selling;
			},
			async enter() {
				const session = locals.session;
				if (!session) return;
				enterSelling(db, session.id, Date.now());
				session.selling = true;
			}
		}
	};
}
