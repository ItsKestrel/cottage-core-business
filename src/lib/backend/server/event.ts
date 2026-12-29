import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { enterSelling } from '../../server/auth/session';
import { clearSessionCookie, setFlashCookie, takeFlashCookie } from '../../server/auth/cookies';
import { getDb } from '../../server/db';
import { serverFiles } from '../../server/files';
import { serverHost } from './host';
import { encodeFlash } from '../flash';
import type { EndpointContext } from '../endpoints';
import type { BackendEvent, Flash } from '../types';

/**
 * A flash kept in a cookie. The cookie covers the whole site, as the browser must send it to
 * /api/load as well as to the page; the path it is for travels in its value, and only a page
 * under that path (`target`) takes it.
 */
function cookieFlash(cookies: Cookies, url: URL, target: URL): Flash {
	return {
		set: (name, value, path) => setFlashCookie(cookies, url, name, encodeFlash(value, path), '/'),
		take: (name) => takeFlashCookie(cookies, name, target.pathname)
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
		flash: cookieFlash(event.cookies, event.url, target),
		host: serverHost(
			db,
			(name) => event.cookies.get(name),
			locals.session
				? { id: locals.session.id, signOut: () => clearSessionCookie(event.cookies) }
				: null
		),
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

/** The context for a request to one of the endpoints in `../endpoints`. */
export function endpointContext(event: RequestEvent): EndpointContext {
	return {
		// Read as it is used: a restore may swap the database while a request's body is on its way.
		get db() {
			return getDb();
		},
		files: serverFiles(),
		get user() {
			return event.locals.user;
		},
		fetch: event.fetch
	};
}
