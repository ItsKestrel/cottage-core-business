import { json } from '@sveltejs/kit';
import { backendTarget } from '../../../lib/server/auth/access';
import { dispatchLoad } from '../../../lib/backend/dispatch';
import { notFound } from '../../../lib/backend/run';
import { backendEvent } from '../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

/** The backend load named by `key`, for the page at `url`: see dispatchLoad. */
export const GET: RequestHandler = async (event) => {
	if (event.locals.backendRefusal) return json(event.locals.backendRefusal);
	const target = backendTarget(event.url);
	if (!target) return json(notFound());
	const { searchParams } = event.url;
	return json(
		await dispatchLoad(
			searchParams.get('key') ?? '',
			target,
			searchParams.get('data') === '1',
			(routeId, params, page, isDataRequest) =>
				backendEvent(event, routeId, params, page, isDataRequest)
		)
	);
};
