import { json } from '@sveltejs/kit';
import { stringify } from 'devalue';
import { backendTarget } from '../../../lib/server/auth/access';
import { runExclusive } from '../../../lib/core/db/lock';
import { isUnder, matchRoute } from '../../../lib/backend/route-match';
import { UNEXPECTED, notFound, runLoad, type LoadResult } from '../../../lib/backend/run';
import { backendEvent } from '../../../lib/backend/server/event';
import { allPageRouteIds, layoutModules, pageModules } from '../../../lib/backend/server/registry';
import type { RequestHandler } from './$types';

/**
 * A page's or layout's backend load, for the page at `url`. `key` is `page:<route id>` or
 * `layout:<route id>`, and must belong to that page: access was decided on `url` alone.
 * Answers a LoadResult, its data encoded with devalue.
 */
export const GET: RequestHandler = async (event) => {
	if (event.locals.backendRefusal) return json(event.locals.backendRefusal);
	const target = backendTarget(event.url);
	if (!target) return json(notFound());
	const key = event.url.searchParams.get('key') ?? '';
	const colon = key.indexOf(':');
	const kind = key.slice(0, colon);
	const routeId = key.slice(colon + 1);
	const modules = kind === 'page' ? pageModules : kind === 'layout' ? layoutModules : null;
	const mod = modules && Object.hasOwn(modules, routeId) ? modules[routeId] : undefined;
	const page = matchRoute(target.pathname, allPageRouteIds);
	const belongs =
		!!page && (kind === 'page' ? page.routeId === routeId : isUnder(page.routeId, routeId));
	if (!mod?.load || !page || !belongs) return json(notFound());
	const load = mod.load;
	// Like SvelteKit's route.id, the page's route even for a layout's load.
	const e = backendEvent(
		event,
		page.routeId,
		page.params,
		target,
		event.url.searchParams.get('data') === '1'
	);
	const result: LoadResult = await runExclusive(() => runLoad(load, e));
	if (result.type !== 'data') return json(result);
	try {
		return json({ type: 'data', data: stringify(result.data) });
	} catch (err) {
		console.error(err);
		return json({ type: 'error', status: UNEXPECTED.status, error: UNEXPECTED });
	}
};
