import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/server/errors';
import { getEvent, updateEvent } from '../../../../../lib/server/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../../lib/server/events/form';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const e = getEvent(getDb(), params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	return { id: e.id, name: e.name, values: rowValues(e), cancelHref: `/events/${e.id}` };
};

export const actions: Actions = {
	default: async ({ request, params }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		const data = await request.formData();
		try {
			updateEvent(db, e.id, eventInputFrom(data));
		} catch (err) {
			if (err instanceof ValidationError)
				return fail(400, { fields: err.fields, values: formValues(data) });
			throw err;
		}
		redirect(303, `/events/${e.id}`);
	}
};
