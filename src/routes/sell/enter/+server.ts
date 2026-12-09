import { redirect } from '@sveltejs/kit';
import { enterSelling } from '../../../lib/server/auth/session';
import { getDb } from '../../../lib/server/db';
import { isSellingOnly } from '../../../lib/areas';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

/**
 * Entering Selling mode. This is an endpoint, not a page, so the client router never preloads
 * it: a hover or touch on a Checkout link can't put the device in Selling mode, only a real visit.
 */
export const GET: RequestHandler = ({ locals }) =>
	runExclusive(async () => {
		if (
			locals.user &&
			!isSellingOnly(locals.user.areas) &&
			locals.session &&
			!locals.session.selling
		) {
			enterSelling(getDb(), locals.session.id, Date.now());
			locals.session.selling = true;
		}
		redirect(303, '/sell');
	});
