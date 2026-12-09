import { fail, redirect } from '@sveltejs/kit';
import { ValidationError } from '../../../../lib/core/errors';
import { createEvent } from '../../../../lib/core/events/events';
import { eventInputFrom, formValues } from '../../../../lib/core/events/form';
import { pastEventChoices } from '../../../../lib/core/events/past';
import { getSettings } from '../../../../lib/core/settings';
import { safeBack } from '../../../../lib/back-link';
import { todayYmd } from '../../../../lib/dates';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db, url }: BackendEvent) => {
	const today = todayYmd((await getSettings(db))?.timezone ?? 'UTC');
	return {
		today,
		pastEvents: await pastEventChoices(db, today),
		cancelHref: safeBack(url.searchParams.get('back')) ?? '/calendar'
	};
};

export const actions = {
	default: async ({ db, formData: data }) => {
		let id: string;
		try {
			id = (await createEvent(db, eventInputFrom(data))).id;
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { fields: e.fields, values: formValues(data) });
			throw e;
		}
		redirect(303, `/events/${id}?tab=plan`);
	}
} satisfies BackendActions;
