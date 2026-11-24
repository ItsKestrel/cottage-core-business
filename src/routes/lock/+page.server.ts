import { redirect } from '@sveltejs/kit';
import { lockSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ locals }) => {
		if (locals.session) lockSession(getDb(), locals.session.id, Date.now());
		redirect(303, '/unlock');
	}
};
