import { redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { invalidateSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import type { Actions } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

export const actions: Actions = {
	default: ({ locals, cookies }) =>
		runExclusive(async () => {
			if (locals.session) invalidateSession(getDb(), locals.session.id);
			clearSessionCookie(cookies);
			redirect(303, '/login');
		})
};
