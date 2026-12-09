import { fail, redirect } from '@sveltejs/kit';
import { setSessionCookie } from '../../lib/server/auth/cookies';
import { createSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { ValidationError } from '../../lib/core/errors';
import { createOwner } from '../../lib/server/users';
import type { Actions } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const values = {
				businessName: str(data, 'businessName'),
				displayName: str(data, 'displayName'),
				username: str(data, 'username'),
				currency: str(data, 'currency').trim().toUpperCase() || 'USD',
				timezone: str(data, 'timezone')
			};
			const db = getDb();
			try {
				const user = await createOwner(db, {
					...values,
					password: str(data, 'password'),
					pin: str(data, 'pin')
				});
				const { token, session } = createSession(db, user.id, {
					userAgent: request.headers.get('user-agent') ?? '',
					now: Date.now()
				});
				setSessionCookie(cookies, url, token, session.expiresAt);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
				throw e;
			}
			redirect(303, '/');
		});
	}
};
