import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { archiveEvent, getEvent, updateEvent } from '../../../../lib/server/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../lib/server/events/form';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const e = getEvent(getDb(), params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	return { id: e.id, values: rowValues(e) };
};

export const actions: Actions = {
	save: async ({ request, params }) => {
		const data = await request.formData();
		try {
			updateEvent(getDb(), params.id, eventInputFrom(data));
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { fields: e.fields, values: formValues(data) });
			throw e;
		}
		return { success: true };
	},
	archive: ({ params }) => {
		archiveEvent(getDb(), params.id);
		redirect(303, '/events');
	}
};
