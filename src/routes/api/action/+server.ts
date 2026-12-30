import { json } from '@sveltejs/kit';
import { backendTarget } from '../../../lib/server/auth/access';
import { dispatchAction } from '../../../lib/backend/dispatch';
import { notFound } from '../../../lib/backend/run';
import { backendEvent } from '../../../lib/backend/server/event';
import { keepHistory } from '../../../lib/sync/history';
import type { RequestHandler } from './$types';

/** A page's form action, for the form's action URL in `url`: see dispatchAction. */
export const POST: RequestHandler = async (event) => {
	if (event.locals.backendRefusal) return json(event.locals.backendRefusal);
	const target = backendTarget(event.url);
	if (!target) return json(notFound());
	return json(
		await dispatchAction(
			target,
			() => event.request.formData(),
			(routeId, params, page, isDataRequest) =>
				backendEvent(event, routeId, params, page, isDataRequest),
			keepHistory
		)
	);
};
