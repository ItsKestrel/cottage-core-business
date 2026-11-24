import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/server/errors';
import { authenticate, isValidPin, setPin } from '../../../lib/server/users';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({ hasPin: locals.user?.hasPin ?? false });

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) redirect(303, '/login');
		const data = await request.formData();
		const pin = str(data, 'pin');
		if (!isValidPin(pin)) return fail(400, { message: 'PIN must be 4 to 6 digits' });
		if (pin !== str(data, 'confirm')) return fail(400, { message: 'PINs do not match' });
		const db = getDb();
		if (user.hasPin && !(await authenticate(db, user.username, str(data, 'password'))))
			return fail(400, { message: 'Wrong password' });
		try {
			await setPin(db, user.id, pin);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { message: Object.values(e.fields)[0] });
			throw e;
		}
		redirect(303, user.role === 'owner' ? '/' : '/sell');
	}
};
