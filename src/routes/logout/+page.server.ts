import { redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { invalidateSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ locals, cookies }) => {
		if (locals.session) invalidateSession(getDb(), locals.session.id);
		clearSessionCookie(cookies);
		redirect(303, '/login');
	}
};
