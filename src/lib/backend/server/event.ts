import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { enterSelling } from '../../server/auth/session';
import { setFlashCookie } from '../../server/auth/cookies';
import { getDb } from '../../server/db';
import { serverFiles } from '../../server/files';
import { serverHost } from './host';
import { decodeFlash, encodeFlash } from '../flash';
import type { BackendEvent, Flash } from '../types';

/**
 * A flash kept in a cookie. The cookie covers the whole site, as the browser must send it to
 * /api/load as well as to the page; the path it is for travels in its value, and only a page
 * under that path (`target`) takes it.
 */
function cookieFlash(cookies: Cookies, url: URL, target: URL): Flash {
	return {
		set: (name, value, path) => setFlashCookie(cookies, url, name, encodeFlash(value, path), '/'),
		take(name) {
			const raw = cookies.get(name);
			if (raw === undefined) return undefined;
			const flash = decodeFlash(raw, target.pathname);
			if (flash === 'elsewhere') return undefined;
			cookies.delete(name, { path: '/' });
			return flash?.value;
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
		flash: cookieFlash(event.cookies, event.url, target),
		host: serverHost(db),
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
