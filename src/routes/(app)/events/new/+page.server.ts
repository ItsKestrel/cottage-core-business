import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { createEvent } from '../../../../lib/server/events/events';
import { eventInputFrom, formValues } from '../../../../lib/server/events/form';
import { pastEventChoices } from '../../../../lib/server/events/past';
import { getSettings } from '../../../../lib/server/settings';
import { safeBack } from '../../../../lib/back-link';
import { todayYmd } from '../../../../lib/dates';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const today = todayYmd(getSettings(db)?.timezone ?? 'UTC');
	return {
		today,
		pastEvents: pastEventChoices(db, today),
		cancelHref: safeBack(url.searchParams.get('back')) ?? '/calendar'
	};
};

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		let id: string;
		try {
			id = createEvent(getDb(), eventInputFrom(data)).id;
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { fields: e.fields, values: formValues(data) });
			throw e;
		}
		redirect(303, `/events/${id}?tab=plan`);
	}
};
