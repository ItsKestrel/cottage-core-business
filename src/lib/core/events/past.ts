import { desc, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events } from '../db/schema';
import { rowValues, type EventFormValues } from './form';

export type PastEventChoice = { id: string; label: string; values: EventFormValues };

/** "Nov 21". */
const shortDay = (ymd: string) =>
	new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(
		new Date(`${ymd}T12:00:00Z`)
	);

/**
 * Events a new one can start from: live events up to today, newest first, the first of each
 * name (trimmed, any case) kept. Their values have the date left blank.
 */
export async function pastEventChoices(db: CoreDb, today: string): Promise<PastEventChoice[]> {
	const seen = new Set<string>();
	const out: PastEventChoice[] = [];
	for (const e of await db
		.select()
		.from(events)
		.where(isNull(events.archivedAt))
		.orderBy(desc(events.date), desc(events.createdAt))
		.all()) {
		if (e.date > today) continue;
		const key = e.name.trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			id: e.id,
			label: `${e.name} (${shortDay(e.date)})`,
			values: { ...rowValues(e), date: '' }
		});
	}
	return out;
}
