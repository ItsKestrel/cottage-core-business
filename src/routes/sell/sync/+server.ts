import { redirect } from '@sveltejs/kit';
import { sellSyncEndpoint } from '../../../lib/backend/endpoints';
import { endpointContext } from '../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

/**
 * The device's queued sales, giveaways and undos. The hook lets a locked session through so the
 * queue drains before the PIN is typed, and checks it passively so syncing is not activity.
 */
export const POST: RequestHandler = (event) => {
	const user = event.locals.user;
	if (!user) redirect(303, '/login');
	return sellSyncEndpoint(endpointContext(event), event.request, user.id);
};
