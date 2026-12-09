import { json } from '@sveltejs/kit';
import type { ActionResult } from '$app/forms';
import { stringify } from 'devalue';
import { backendTarget } from '../../../lib/server/auth/access';
import { runExclusive } from '../../../lib/core/db/lock';
import { matchRoute } from '../../../lib/backend/route-match';
import {
	UNEXPECTED,
	actionLocation,
	actionName,
	notFound,
	runAction
} from '../../../lib/backend/run';
import { backendEvent } from '../../../lib/backend/server/event';
import { allPageRouteIds, pageModules } from '../../../lib/backend/server/registry';
import type { RequestHandler } from './$types';

/**
 * A page's form action, for the form's action URL in `url` (`?/name`, or the default action).
 * Answers SvelteKit's own action-result JSON, so `deserialize` from `$app/forms` reads it.
 */
export const POST: RequestHandler = async (event) => {
	if (event.locals.backendRefusal) return json(event.locals.backendRefusal);
	const target = backendTarget(event.url);
	if (!target) return json(notFound());
	const location = actionLocation(target);
	const page = matchRoute(target.pathname, allPageRouteIds);
	const actions =
		page && Object.hasOwn(pageModules, page.routeId)
			? pageModules[page.routeId].actions
			: undefined;
	if (!page || !actions) return json({ ...notFound(), location });

	// The body is read before the lock: a slow client must not hold up everyone else.
	let formData: FormData;
	try {
		formData = await event.request.formData();
	} catch {
		return json({
			type: 'error',
			status: 400,
			error: { status: 400, message: 'Bad Request' },
			location
		});
	}
	const e = { ...backendEvent(event, page.routeId, page.params, target, false), formData };
	const result = await runExclusive(() => runAction(actions, actionName(target), e));
	return json(encode(result, location));
};

/** As SvelteKit sends it: data encoded with devalue, and a success with no data as a 204. */
function encode(result: ActionResult, location: string) {
	if (result.type !== 'success' && result.type !== 'failure') return result;
	if (result.type === 'success' && !result.data) return { ...result, status: 204, data: undefined };
	try {
		return { ...result, data: stringify(result.data) };
	} catch (err) {
		console.error(err);
		return { type: 'error', status: UNEXPECTED.status, error: UNEXPECTED, location };
	}
}
