import { fail } from '@sveltejs/kit';
import { areasText, parseAreas } from '../../../../lib/areas';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { createUser, disableUser, setAreas, setPassword } from '../../../../lib/server/users';
import { listUsers } from '../../../../lib/core/users';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const load: PageServerLoad = ({ url, locals }) =>
	runExclusive(async () => {
		const all = (await listUsers(getDb())).map((u) => {
			const areas = areasText(u.areas);
			return {
				id: u.id,
				name: u.displayName,
				areas,
				areaIds: u.areas,
				detail: u.hasPin ? areas : `${areas} · No PIN yet`,
				username: u.username,
				canDisable: u.id !== locals.user?.id,
				disabled: u.disabled
			};
		});
		const items = all.filter((u) => !u.disabled);
		const want = url.searchParams.get('item');
		return {
			items,
			archived: all.filter((u) => u.disabled),
			selected: items.find((u) => u.id === want)?.id ?? null,
			adding: url.searchParams.get('add') === '1'
		};
	});

export const actions: Actions = {
	create: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const areas = parseAreas(data.getAll('areas'));
			// Typed values go back as text: the ticked areas joined with commas.
			const values = {
				username: str(data, 'username'),
				displayName: str(data, 'displayName'),
				areas: areas.join(',')
			};
			try {
				await createUser(getDb(), {
					username: values.username,
					displayName: values.displayName,
					password: str(data, 'password'),
					areas
				});
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'create', id: null, fields: e.fields, values });
				throw e;
			}
			return { success: true };
		});
	},
	setAreas: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const userId = str(data, 'userId');
			const areas = parseAreas(data.getAll('areas'));
			try {
				setAreas(getDb(), userId, areas);
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, {
						action: 'setAreas',
						id: userId,
						fields: e.fields,
						values: { areas: areas.join(',') }
					});
				throw e;
			}
			return { success: true };
		});
	},
	resetPassword: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const userId = str(data, 'userId');
			try {
				await setPassword(getDb(), userId, str(data, 'password'), {
					keepSessionId: locals.session?.id
				});
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'resetPassword', id: userId, fields: e.fields, userId });
				throw e;
			}
			return { success: true };
		});
	},
	disable: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const userId = str(data, 'userId');
			try {
				disableUser(getDb(), userId);
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'disable', id: userId, fields: e.fields, userId });
				throw e;
			}
			return { success: true };
		});
	}
};
