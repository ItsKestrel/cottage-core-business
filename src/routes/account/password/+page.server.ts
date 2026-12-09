import { fail, redirect } from '@sveltejs/kit';
import { isValidPassword, normalizeUsername } from '../../../lib/server/auth/password';
import { loginGuard } from '../../../lib/server/auth/rate-limit';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/core/errors';
import { authenticate, setPassword } from '../../../lib/server/users';
import type { Actions } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	default: async ({ request, locals, getClientAddress }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const user = locals.user;
			const session = locals.session;
			if (!user || !session) redirect(303, '/login');
			const password = str(data, 'password');
			if (password !== str(data, 'confirm'))
				return fail(400, { message: 'Passwords do not match' });
			if (!isValidPassword(password))
				return fail(400, { message: 'Password must be at least 8 characters' });
			// Shares the sign-in limiter: this form checks the password too.
			const name = normalizeUsername(user.username);
			const ip = getClientAddress();
			const now = Date.now();
			if (loginGuard.isBlocked(name, ip, now))
				return fail(429, { message: 'Too many attempts. Try again in 15 minutes.' });
			// Record first so concurrent attempts are counted; reset on success.
			loginGuard.recordFailure(name, ip, now);
			const db = getDb();
			if (!(await authenticate(db, user.username, str(data, 'current'))))
				return fail(400, { message: 'Current password is wrong' });
			loginGuard.reset(name, ip);
			try {
				// Every other device signs in again with the new password; this one stays signed in.
				await setPassword(db, user.id, password, { keepSessionId: session.id });
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { message: Object.values(e.fields)[0] });
				throw e;
			}
			return { changed: true };
		});
	}
};
