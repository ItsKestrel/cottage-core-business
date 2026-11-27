import { getDb } from '../../../lib/server/db';
import { listEvents, type EventRow } from '../../../lib/server/events/events';
import { bpsToPercent } from '../../../lib/tax-rate';
import { ymdText } from '../../../lib/dates';
import type { PageServerLoad } from './$types';

const row = (e: EventRow) => ({
	id: e.id,
	name: e.name,
	dateText: ymdText(e.date),
	timeText: e.startTime ? (e.endTime ? `${e.startTime}-${e.endTime}` : e.startTime) : null,
	location: e.location,
	taxText: e.taxRateBps === null ? null : `${bpsToPercent(e.taxRateBps)}% tax`
});

export const load: PageServerLoad = () => {
	const db = getDb();
	const { upcoming, past } = listEvents(db);
	return { upcoming: upcoming.map(row), past: past.map(row) };
};
