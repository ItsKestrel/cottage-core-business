import { fail, redirect } from '@sveltejs/kit';
import { normalizeUsername } from '../../../lib/server/auth/password';
import { loginGuard } from '../../../lib/server/auth/rate-limit';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/core/errors';
import { authenticate, setPin } from '../../../lib/server/users';
import { isValidPin } from '../../../lib/core/users';
import { landingPath } from '../../../lib/areas';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => ({ hasPin: locals.user?.hasPin ?? false }));

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	default: async ({ request, locals, getClientAddress }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const user = locals.user;
			if (!user) redirect(303, '/login');
			const pin = str(data, 'pin');
			if (!isValidPin(pin)) return fail(400, { message: 'PIN must be 4 to 6 digits' });
			if (pin !== str(data, 'confirm')) return fail(400, { message: 'PINs do not match' });
			const db = getDb();
			if (user.hasPin) {
				// Shares the sign-in limiter: this form checks the password too.
				const name = normalizeUsername(user.username);
				const ip = getClientAddress();
				const now = Date.now();
				if (loginGuard.isBlocked(name, ip, now))
					return fail(429, { message: 'Too many attempts. Try again in 15 minutes.' });
				// Record first so concurrent attempts are counted; reset on success.
				loginGuard.recordFailure(name, ip, now);
				if (!(await authenticate(db, user.username, str(data, 'password')))) {
					return fail(400, { message: 'Wrong password' });
				}
				loginGuard.reset(name, ip);
			}
			try {
				await setPin(db, user.id, pin);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { message: Object.values(e.fields)[0] });
				throw e;
			}
			redirect(303, landingPath(user.areas));
		});
	}
};
