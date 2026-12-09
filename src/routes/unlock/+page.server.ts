import { fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { pinAttemptsRemaining, unlockWithPin } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { safeMakeReturn } from '../../lib/return-to';
import { can, landingPath } from '../../lib/areas';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => ({
		displayName: locals.user?.displayName ?? ''
	}));

export const actions: Actions = {
	default: async ({ request, locals, cookies, url }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			if (!locals.session || !locals.user) redirect(303, '/login');
			const pin = data.get('pin');
			const db = getDb();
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
			// A device in Selling mode goes back to selling, never into the app (unless Selling was taken away).
			if (locals.session.selling && can(locals.user.areas, 'selling')) redirect(303, '/sell');
			// Helpers cannot use Make pages, so they never get a return target.
			const back = can(locals.user.areas, 'kitchen')
				? safeMakeReturn(url.searchParams.get('returnTo'))
				: null;
			if (back) redirect(303, back);
			redirect(303, landingPath(locals.user.areas));
		});
	}
};
