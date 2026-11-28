import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	archiveEvent,
	boothFeeExpense,
	getEvent,
	recordBoothFee,
	updateEvent
} from '../../../../lib/server/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../lib/server/events/form';
import { getSettings } from '../../../../lib/server/settings';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const e = getEvent(db, params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	const recorded = boothFeeExpense(db, e.id);
	const currency = getSettings(db)?.currency ?? 'USD';
	return {
		id: e.id,
		values: rowValues(e),
		// The booth fee as an expense: a link once recorded, else a button when there is a fee.
		boothFee: recorded
			? { recorded: true as const, href: `/expenses/${recorded}` }
			: e.boothFeeCents && e.boothFeeCents > 0
				? { recorded: false as const, text: formatMoney(e.boothFeeCents, currency, 'en-US') }
				: null
	};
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
	boothFee: ({ params, locals }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		try {
			recordBoothFee(db, e.id, locals.user?.id ?? null, Date.now());
		} catch (err) {
			if (err instanceof ValidationError) return fail(400, { boothFeeError: err.message });
			throw err;
		}
		return { boothFeeRecorded: true };
	},
	archive: ({ params }) => {
		archiveEvent(getDb(), params.id);
		redirect(303, '/events');
	}
};
