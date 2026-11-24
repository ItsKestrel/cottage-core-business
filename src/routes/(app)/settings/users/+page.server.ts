import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { createUser, disableUser, listUsers, setPassword } from '../../../../lib/server/users';
import type { Actions, PageServerLoad } from './$types';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const load: PageServerLoad = () => ({ users: listUsers(getDb()) });

export const actions: Actions = {
	create: async ({ request }) => {
		const data = await request.formData();
		const values = {
			username: str(data, 'username'),
			displayName: str(data, 'displayName'),
			role: str(data, 'role') === 'owner' ? ('owner' as const) : ('helper' as const)
		};
		try {
			await createUser(getDb(), { ...values, password: str(data, 'password') });
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		return { success: true };
	},
	resetPassword: async ({ request, locals }) => {
		const data = await request.formData();
		const userId = str(data, 'userId');
		try {
			await setPassword(getDb(), userId, str(data, 'password'), {
				keepSessionId: locals.session?.id
			});
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, userId });
			throw e;
		}
		return { success: true };
	},
	disable: async ({ request }) => {
		const data = await request.formData();
		const userId = str(data, 'userId');
		try {
			disableUser(getDb(), userId);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, userId });
			throw e;
		}
		return { success: true };
	}
};
