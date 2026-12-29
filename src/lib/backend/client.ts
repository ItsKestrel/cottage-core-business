// How pages reach their backend: a load and a form post, each a request through the transport.
import { error, redirect, type LoadEvent } from '@sveltejs/kit';
import { deserialize, type ActionResult } from '$app/forms';
import { browser } from '$app/env';
import { navigating } from '$app/state';
import { parse } from 'devalue';
import { transport } from '../impl/transport';
import type { BackendLoad, LoadDataOf } from './types';

type Wire =
	| { type: 'data'; data: string }
	| { type: 'redirect'; status: number; location: string }
	| { type: 'error'; status: number; error: App.Error };

const loadPath = (key: string, url: string, params: Record<string, string>, data: 0 | 1) =>
	`/api/load?${new URLSearchParams({ key, url, params: JSON.stringify(params), data: String(data) })}`;

/** The answer the server rendered into the page, which hydration reuses instead of asking again. */
const rendered = (path: string) =>
	!!document.querySelector(`script[data-sveltekit-fetched][data-url=${JSON.stringify(path)}]`);

/**
 * Runs the backend load named by `key` (`page:<route id>` or `layout:<route id>`) for this page.
 * A redirect or error from the backend, or from the access check, is thrown as SvelteKit's own.
 */
export async function backendLoad<L extends BackendLoad>(
	event: LoadEvent,
	key: string
): Promise<LoadDataOf<L>> {
	// A layout's server load never reran on navigation unless it read the URL; a backend layout
	// load still names the page (the access check needs it) without depending on it.
	const read = <T>(fn: () => T): T => (key.startsWith('layout:') ? event.untrack(fn) : fn());
	const url = read(() => event.url.pathname + event.url.search);
	const params = read(() => ({ ...event.params }) as Record<string, string>);
	// Opening a page is not a data request; neither is hydrating it. A client navigation is.
	const asPage = loadPath(key, url, params, 0);
	const path = browser && !rendered(asPage) ? loadPath(key, url, params, 1) : asPage;
	// Opening another page in the browser: when the server can't be reached or is down, open it the
	// ordinary way instead, so the browser (or, offline, the offline page) answers. Only for the
	// navigation in progress to this page, checked when the load fails (a hover preload can become
	// that navigation while it runs): a preload, or a rerun after invalidate(), fails as usual.
	const opening = (): URL | null => {
		const to = browser ? navigating.to?.url : undefined;
		return to && to.pathname + to.search === url ? to : null;
	};
	let res: Response;
	try {
		res = await transport.request(path, undefined, event.fetch);
	} catch (err) {
		const to = opening();
		if (to) return openInFull(to);
		throw err;
	}
	if (!res.ok) {
		const to = res.status >= 500 ? opening() : null;
		if (to) return openInFull(to);
		error(res.status, messageOf(res, await res.text().catch(() => '')));
	}
	let r: Wire;
	try {
		r = (await res.json()) as Wire;
	} catch (err) {
		// Not an answer from this app: the offline page, or a proxy's page in front of it.
		const to = opening();
		if (to) return openInFull(to);
		throw err;
	}
	if (r.type === 'redirect') redirect(r.status as Parameters<typeof redirect>[0], r.location);
	if (r.type === 'error') {
		const { message, status: _status, ...rest } = r.error;
		error(r.status, message, rest);
	}
	return parse(r.data) as LoadDataOf<L>;
}

/** Posts a form to its page's backend action. `action` is the form's action, as in `?/save`. */
export async function callAction(
	action: string | URL,
	formData: FormData,
	init: { signal?: AbortSignal } = {}
): Promise<ActionResult> {
	const target = new URL(action, location.href);
	const res = await transport.request(
		`/api/action?${new URLSearchParams({ url: target.pathname + target.search })}`,
		{ method: 'POST', body: formData, cache: 'no-store', signal: init.signal }
	);
	const text = await res.text();
	if (res.ok) return deserialize(text);
	// Refused before the action ran: the CSRF check, a restore, a bad request.
	let message = res.statusText;
	try {
		const body = JSON.parse(text) as { message?: unknown };
		if (typeof body.message === 'string') message = body.message;
	} catch {
		if (text) message = text;
	}
	return { type: 'error', status: res.status, error: { status: res.status, message } };
}

/**
 * The message of a load the server refused: its JSON `message`, or its text when that is not an
 * HTML page, or the status text.
 */
function messageOf(res: Response, text: string): string {
	try {
		const body = JSON.parse(text) as { message?: unknown };
		if (typeof body.message === 'string') return body.message;
	} catch {
		if (text && !/^\s*</.test(text)) return text;
	}
	return res.statusText || 'Internal Error';
}

/**
 * Opens `url` with a full page load. Never settles, so SvelteKit shows nothing in the meantime.
 */
function openInFull(url: URL): Promise<never> {
	location.assign(url.href);
	return new Promise<never>(() => {});
}
