import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createEvent, eventsOn, listEvents, taxFor } from '../../src/lib/core/events/events';
import { openTestDb } from './helpers/db';

const BASE = { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' };
let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
});

const ev = async (name: string, date: string, startTime?: string) =>
	await createEvent(db, { name, date, startTime });

describe('events', () => {
	it('lists upcoming before past by business day', async () => {
		// 2026-03-02 03:00 UTC is still Mar 1 in New York.
		await updateSettings(db, BASE);
		await updateSettings(db, { timezone: 'America/New_York' });
		const now = new Date('2026-03-02T03:00:00Z');
		await ev('Yesterday', '2026-02-28');
		await ev('Tonight', '2026-03-01');
		await ev('Later', '2026-03-20');
		await ev('Sooner', '2026-03-05');
		const { upcoming, past } = await listEvents(db, now);
		expect(upcoming.map((e) => e.name)).toEqual(['Tonight', 'Sooner', 'Later']);
		expect(past.map((e) => e.name)).toEqual(['Yesterday']);
	});

	it('eventsOn returns two same-day events in start order', async () => {
		await ev('Evening', '2026-04-04', '17:00');
		await ev('Morning', '2026-04-04', '08:00');
		await ev('Other day', '2026-04-05', '07:00');
		expect((await eventsOn(db, '2026-04-04')).map((e) => e.name)).toEqual(['Morning', 'Evening']);
	});

	it('taxFor uses the event override, else the default', async () => {
		await updateSettings(db, { ...BASE, taxMode: 'added', taxRateBps: 700 });
		const withRate = await createEvent(db, { name: 'Fair', date: '2026-04-04', taxRateBps: 650 });
		const without = await ev('Market', '2026-04-04');
		expect(await taxFor(db, withRate.id)).toEqual({ mode: 'added', rateBps: 650 });
		expect(await taxFor(db, without.id)).toEqual({ mode: 'added', rateBps: 700 });
		expect(await taxFor(db, null)).toEqual({ mode: 'added', rateBps: 700 });
	});
});
