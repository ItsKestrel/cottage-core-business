import { redirect } from '@sveltejs/kit';
import { relativeTime } from '../../../../lib/dates';
import { clearSessionCookie } from '../../../../lib/server/auth/cookies';
import { invalidateSession, listSessions } from '../../../../lib/server/auth/session';
import { getDb } from '../../../../lib/server/db';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => {
		const now = Date.now();
		return {
			sessions: listSessions(getDb()).map((s) => ({
				id: s.id,
				deviceLabel: s.deviceLabel,
				displayName: s.displayName,
				username: s.username,
				lastActive: relativeTime(s.lastSeenAt, now),
				current: s.id === locals.session?.id
			}))
		};
	});

export const actions: Actions = {
	signOut: async ({ request, locals, cookies }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const id = data.get('sessionId');
			if (typeof id !== 'string' || id === '') return { success: false };
			invalidateSession(getDb(), id);
			if (id === locals.session?.id) {
				clearSessionCookie(cookies);
				redirect(303, '/login');
			}
			return { success: true };
		});
	}
};
