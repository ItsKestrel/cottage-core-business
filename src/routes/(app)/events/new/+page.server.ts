import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { createEvent } from '../../../../lib/server/events/events';
import { eventInputFrom, formValues } from '../../../../lib/server/events/form';
import { getSettings } from '../../../../lib/server/settings';
import { todayYmd } from '../../../../lib/dates';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	today: todayYmd(getSettings(getDb())?.timezone ?? 'UTC')
});

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		try {
			createEvent(getDb(), eventInputFrom(data));
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { fields: e.fields, values: formValues(data) });
			throw e;
		}
		redirect(303, '/events');
	}
};
