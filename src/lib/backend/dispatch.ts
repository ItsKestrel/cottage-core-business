// Runs a page's backend load or action for whichever host is asking: the web server's endpoints, or
// a build that keeps its data on the device. Deciding who may open the page is up to the host.
import type { ActionResult } from '$app/forms';
import { stringify } from 'devalue';
import { runExclusive } from '../core/db/lock';
import { allPageRouteIds, layoutModules, pageModules } from './registry';
import { isUnder, matchRoute } from './route-match';
import {
	UNEXPECTED,
	actionLocation,
	actionName,
	notFound,
	runAction,
	runLoad,
	type Around,
	type LoadResult
} from './run';
import type { BackendAction, BackendEvent } from './types';

/** The host's event for the page at `target`, whose route and params have been matched. */
export type MakeEvent = (
	routeId: string,
	params: Record<string, string>,
	target: URL,
	isDataRequest: boolean
) => BackendEvent;

/** What /api/load answers: a LoadResult, its data encoded with devalue. */
export type WireLoad =
	| { type: 'data'; data: string }
	| { type: 'redirect'; status: number; location: string }
	| { type: 'error'; status: number; error: App.Error };

/**
 * A page's or layout's backend load, for the page at `target`. `key` is `page:<route id>` or
 * `layout:<route id>`, and must belong to that page: access was decided on `target` alone.
 */
export async function dispatchLoad(
	key: string,
	target: URL,
	isDataRequest: boolean,
	makeEvent: MakeEvent
): Promise<WireLoad> {
	const colon = key.indexOf(':');
	const kind = key.slice(0, colon);
	const routeId = key.slice(colon + 1);
	const modules = kind === 'page' ? pageModules : kind === 'layout' ? layoutModules : null;
	const mod = modules && Object.hasOwn(modules, routeId) ? modules[routeId] : undefined;
	const page = matchRoute(target.pathname, allPageRouteIds);
	const belongs =
		!!page && (kind === 'page' ? page.routeId === routeId : isUnder(page.routeId, routeId));
	if (!mod?.load || !page || !belongs) return notFound();
	const load = mod.load;
	// Like SvelteKit's route.id, the page's route even for a layout's load.
	const e = makeEvent(page.routeId, page.params, target, isDataRequest);
	const result: LoadResult = await runExclusive(() => runLoad(load, e));
	if (result.type !== 'data') return result;
	try {
		return { type: 'data', data: stringify(result.data) };
	} catch (err) {
		console.error(err);
		return { type: 'error', status: UNEXPECTED.status, error: UNEXPECTED };
	}
}

/** The page a form's action URL is on, and what that page can do. */
function actionPage(target: URL) {
	const page = matchRoute(target.pathname, allPageRouteIds);
	const actions =
		page && Object.hasOwn(pageModules, page.routeId)
			? pageModules[page.routeId].actions
			: undefined;
	return page && actions ? { ...page, actions } : null;
}

/** The action a form's action URL names; null when there's none. */
export function resolveAction(target: URL): {
	routeId: string;
	params: Record<string, string>;
	name: string;
	action: BackendAction;
} | null {
	const page = actionPage(target);
	const name = actionName(target);
	if (!page || !Object.hasOwn(page.actions, name)) return null;
	return { routeId: page.routeId, params: page.params, name, action: page.actions[name] };
}

/**
 * A page's form action, for the form's action URL `target` (`?/name`, or the default action).
 * Answers SvelteKit's own action-result JSON, so `deserialize` from `$app/forms` reads it.
 */
export async function dispatchAction(
	target: URL,
	readForm: () => Promise<FormData>,
	makeEvent: MakeEvent,
	around: Around = (_e, _action, run) => run()
): Promise<Record<string, unknown>> {
	const location = actionLocation(target);
	const page = actionPage(target);
	if (!page) return { ...notFound(), location };
	const { actions } = page;

	// The body is read before the lock: a slow client must not hold up everyone else.
	let formData: FormData;
	try {
		formData = await readForm();
	} catch {
		return {
			type: 'error',
			status: 400,
			error: { status: 400, message: 'Bad Request' },
			location
		};
	}
	const e = { ...makeEvent(page.routeId, page.params, target, false), formData };
	const name = actionName(target);
	const result = await runExclusive(() => around(e, name, () => runAction(actions, name, e)));
	return encode(result, location);
}

/** As SvelteKit sends it: data encoded with devalue, and a success with no data as a 204. */
function encode(result: ActionResult, location: string): Record<string, unknown> {
	if (result.type !== 'success' && result.type !== 'failure') return result;
	if (result.type === 'success' && !result.data) return { ...result, status: 204, data: undefined };
	try {
		return { ...result, data: stringify(result.data) };
	} catch (err) {
		console.error(err);
		return { type: 'error', status: UNEXPECTED.status, error: UNEXPECTED, location };
	}
}
