import { fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { pinAttemptsRemaining, unlockWithPin } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	displayName: locals.user?.displayName ?? ''
});

export const actions: Actions = {
	default: async ({ request, locals, cookies }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const data = await request.formData();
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
		redirect(303, locals.user.role === 'owner' ? '/' : '/sell');
	}
};
