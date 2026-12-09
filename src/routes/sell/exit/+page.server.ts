import { error, fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../../lib/server/auth/cookies';
import {
	leaveSelling,
	pinAttemptsRemaining,
	unlockWithPin
} from '../../../lib/server/auth/session';
import { getDb } from '../../../lib/server/db';
import { safeExitTarget } from '../../../lib/return-to';
import { isSellingOnly } from '../../../lib/areas';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => {
		// Selling-only users stay in Selling mode; there is nothing for them to exit to.
		if (!locals.user || isSellingOnly(locals.user.areas)) redirect(303, '/sell');
		return { displayName: locals.user.displayName };
	});

export const actions: Actions = {
	default: async ({ request, locals, cookies, url }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			if (!locals.session || !locals.user) redirect(303, '/login');
			if (isSellingOnly(locals.user.areas)) error(403, 'Not allowed for this account');
			const pin = form.get('pin');
			const db = getDb();
			// The same counter as /unlock: five wrong PINs sign the device out.
			const result = await unlockWithPin(
				db,
				locals.session.id,
				typeof pin === 'string' ? pin : '',
				Date.now()
			);
			if (result === 'signed_out') {
				clearSessionCookie(cookies);
				redirect(303, '/login?reason=pin');
			}
			if (result === 'wrong')
				return fail(400, {
					message: 'Wrong PIN',
					remaining: pinAttemptsRemaining(db, locals.session.id)
				});
			leaveSelling(db, locals.session.id);
			redirect(303, safeExitTarget(url.searchParams.get('to')) ?? '/');
		});
	}
};
