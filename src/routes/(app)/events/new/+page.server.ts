import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { createEvent } from '../../../../lib/core/events/events';
import { eventInputFrom, formValues } from '../../../../lib/core/events/form';
import { pastEventChoices } from '../../../../lib/core/events/past';
import { getSettings } from '../../../../lib/core/settings';
import { safeBack } from '../../../../lib/back-link';
import { todayYmd } from '../../../../lib/dates';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const today = todayYmd((await getSettings(db))?.timezone ?? 'UTC');
		return {
			today,
			pastEvents: await pastEventChoices(db, today),
			cancelHref: safeBack(url.searchParams.get('back')) ?? '/calendar'
		};
	});

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			let id: string;
			try {
				id = (await createEvent(getDb(), eventInputFrom(data))).id;
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { fields: e.fields, values: formValues(data) });
				throw e;
			}
			redirect(303, `/events/${id}?tab=plan`);
		});
	}
};
