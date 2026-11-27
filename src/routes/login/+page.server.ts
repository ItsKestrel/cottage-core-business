import { fail, redirect } from '@sveltejs/kit';
import { ALLOW_INSECURE_HTTP } from '$app/env/private';
import { cookieSecure } from '../../lib/server/auth/access';
import { setSessionCookie } from '../../lib/server/auth/cookies';
import { normalizeUsername } from '../../lib/server/auth/password';
import { loginGuard } from '../../lib/server/auth/rate-limit';
import { createSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { authenticate } from '../../lib/server/users';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => ({
	insecureHttp: cookieSecure(url, ALLOW_INSECURE_HTTP) && url.protocol === 'http:',
	reason: url.searchParams.get('reason')
});

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const data = await request.formData();
		const username = str(data, 'username');
		const name = normalizeUsername(username);
		const ip = getClientAddress();
		const now = Date.now();
		if (loginGuard.isBlocked(name, ip, now))
			return fail(429, { message: 'Too many attempts. Try again in 15 minutes.', username });

		// Count the attempt before the slow verify so concurrent requests can't all slip past
		// the check; a successful login resets the key below.
		loginGuard.recordFailure(name, ip, now);
		const db = getDb();
		const user = await authenticate(db, username, str(data, 'password'));
		if (!user) {
			return fail(400, { message: 'Wrong username or password', username });
		}
		loginGuard.reset(name, ip);
		const { token, session } = createSession(db, user.id, {
			userAgent: request.headers.get('user-agent') ?? '',
			now
		});
		setSessionCookie(cookies, url, token, session.expiresAt);
		redirect(303, user.role === 'owner' ? '/' : '/sell');
	}
};
