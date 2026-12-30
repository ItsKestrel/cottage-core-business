import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import type { ActionResult } from '$app/forms';
import type { BackendActions, BackendEvent, BackendLoad } from './types';

export type LoadResult =
	| { type: 'data'; data: unknown }
	| { type: 'redirect'; status: number; location: string }
	| { type: 'error'; status: number; error: App.Error };

/** What an unexpected failure shows: SvelteKit's own wording, with nothing from the error itself. */
export const UNEXPECTED: App.Error = { status: 500, message: 'Internal Error' };

export const notFound = (): { type: 'error'; status: 404; error: App.Error } => ({
	type: 'error',
	status: 404,
	error: { status: 404, message: 'Not Found' }
});

/** A thrown redirect or error as a result; anything else is logged and becomes a plain 500. */
function thrown(
	err: unknown
): Extract<LoadResult, { type: 'redirect' }> | Extract<LoadResult, { type: 'error' }> {
	if (isRedirect(err)) return { type: 'redirect', status: err.status, location: err.location };
	if (isHttpError(err)) return { type: 'error', status: err.status, error: err.body };
	console.error(err);
	return { type: 'error', status: UNEXPECTED.status, error: { ...UNEXPECTED } };
}

export async function runLoad(load: BackendLoad, e: BackendEvent): Promise<LoadResult> {
	try {
		return { type: 'data', data: (await load(e)) ?? null };
	} catch (err) {
		return thrown(err);
	}
}

/** The action URL without its `/name` key: where the result lands, as SvelteKit reports it. */
export function actionLocation(url: URL): string {
	const location = new URL(url);
	for (const key of location.searchParams.keys()) {
		if (key.startsWith('/')) {
			location.searchParams.delete(key);
			break;
		}
	}
	return location.pathname + location.search;
}

/** The action a URL names: its first search key that starts with `/`, or `default`. */
export function actionName(url: URL): string {
	for (const key of url.searchParams.keys()) if (key.startsWith('/')) return key.slice(1);
	return 'default';
}

/** Runs around an action while the lock is held, e.g. to keep what it replaces. */
export type Around = (
	e: BackendEvent & { formData: FormData },
	action: string,
	run: () => Promise<ActionResult>
) => Promise<ActionResult>;

export async function runAction(
	actions: BackendActions,
	name: string,
	e: BackendEvent & { formData: FormData }
): Promise<ActionResult> {
	const location = actionLocation(e.url);
	if (!Object.hasOwn(actions, name)) return { ...notFound(), location };
	try {
		const data = await actions[name](e);
		if (isActionFailure(data))
			return {
				type: 'failure',
				status: data.status,
				data: data.data as Record<string, unknown> | undefined,
				location
			};
		return {
			type: 'success',
			status: 200,
			data: data == null ? undefined : (data as Record<string, unknown>),
			location
		};
	} catch (err) {
		const r = thrown(err);
		return r.type === 'redirect' ? r : { ...r, location };
	}
}
