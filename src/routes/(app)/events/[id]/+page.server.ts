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
import { eventSummary } from '../../../../lib/server/reports/events';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const e = getEvent(db, params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	const recorded = boothFeeExpense(db, e.id);
	const currency = getSettings(db)?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const sum = eventSummary(db, e.id)!;
	return {
		id: e.id,
		values: rowValues(e),
		// The booth fee as an expense: a link once recorded, else a button when there is a fee.
		boothFee: recorded
			? { recorded: true as const, href: `/expenses/${recorded}` }
			: e.boothFeeCents && e.boothFeeCents > 0
				? { recorded: false as const, text: formatMoney(e.boothFeeCents, currency, 'en-US') }
				: null,
		summary: {
			salesText: money(sum.salesCents),
			discountText: sum.discountCents > 0 ? money(sum.discountCents) : null,
			taxText: money(sum.taxCents),
			cogsText: money(sum.cogsCents),
			giveawayText: money(sum.giveawayCostCents),
			tossedText: money(sum.tossedCostCents),
			boothFee: sum.boothFee.recorded
				? {
						recorded: true as const,
						text: money(sum.boothFee.cents),
						href: `/expenses/${sum.boothFee.expenseId}`
					}
				: {
						recorded: false as const,
						text: sum.boothFee.cents === null ? null : money(sum.boothFee.cents)
					},
			otherText: money(sum.otherExpensesCents),
			profitText: money(sum.profitCents),
			costsMissing: sum.costsMissing
		}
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
