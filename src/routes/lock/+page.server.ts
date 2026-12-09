import { redirect } from '@sveltejs/kit';
import { lockSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { safeMakeReturn, unlockUrl } from '../../lib/return-to';
import type { Actions } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

export const actions: Actions = {
	default: async ({ locals, request }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			const target = safeMakeReturn(form.get('returnTo'));
			if (locals.session) lockSession(getDb(), locals.session.id, Date.now());
			redirect(303, unlockUrl(target));
		});
	}
};
