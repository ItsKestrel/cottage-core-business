import { fail, redirect } from '@sveltejs/kit';
import { desc, isNull } from 'drizzle-orm';
import { getDb } from '../../../../lib/server/db';
import { events } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import { createEvent } from '../../../../lib/server/events/events';
import { eventInputFrom, formValues, rowValues } from '../../../../lib/server/events/form';
import { getSettings } from '../../../../lib/server/settings';
import { safeBack } from '../../../../lib/back-link';
import { todayYmd } from '../../../../lib/dates';
import type { Actions, PageServerLoad } from './$types';

/** "Nov 21". */
const shortDay = (ymd: string) =>
	new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(
		new Date(`${ymd}T12:00:00Z`)
	);

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const today = todayYmd(getSettings(db)?.timezone ?? 'UTC');
	// Live events up to today, newest first; the first of each name (trimmed, any case) is kept.
	const seen = new Set<string>();
	const pastEvents = [];
	for (const e of db
		.select()
		.from(events)
		.where(isNull(events.archivedAt))
		.orderBy(desc(events.date), desc(events.createdAt))
		.all()) {
		if (e.date > today) continue;
		const key = e.name.trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		pastEvents.push({
			id: e.id,
			label: `${e.name} (${shortDay(e.date)})`,
			values: { ...rowValues(e), date: '' }
		});
	}
	return {
		today,
		pastEvents,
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
