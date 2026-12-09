import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/core/errors';
import { getEvent, updateEvent } from '../../../../../lib/core/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../../lib/core/events/form';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ params }) =>
	runExclusive(async () => {
		const e = await getEvent(getDb(), params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		return { id: e.id, name: e.name, values: rowValues(e), cancelHref: `/events/${e.id}` };
	});

export const actions: Actions = {
	default: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			const e = await getEvent(db, params.id);
			if (!e || e.archivedAt !== null) error(404, 'Event not found');
			try {
				await updateEvent(db, e.id, eventInputFrom(data));
			} catch (err) {
				if (err instanceof ValidationError)
					return fail(400, { fields: err.fields, values: formValues(data) });
				throw err;
			}
			redirect(303, `/events/${e.id}`);
		});
	}
};
