import { error, fail, redirect } from '@sveltejs/kit';
import { ValidationError } from '../../../../../lib/core/errors';
import { getEvent, updateEvent } from '../../../../../lib/core/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../../lib/core/events/form';
import type { BackendActions, BackendEvent } from '../../../../../lib/backend/types';

export const load = async ({ db, params }: BackendEvent) => {
	const e = await getEvent(db, params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	return { id: e.id, name: e.name, values: rowValues(e), cancelHref: `/events/${e.id}` };
};

export const actions = {
	default: async ({ db, params, formData: data }) => {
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
	}
} satisfies BackendActions;
