import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createEvent, eventsOn, listEvents, taxFor } from '../../src/lib/server/events/events';

const BASE = { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' };
let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const ev = (name: string, date: string, startTime?: string) =>
	createEvent(db, { name, date, startTime });

describe('events', () => {
	it('lists upcoming before past by business day', () => {
		// 2026-03-02 03:00 UTC is still Mar 1 in New York.
		updateSettings(db, BASE);
		updateSettings(db, { timezone: 'America/New_York' });
		const now = new Date('2026-03-02T03:00:00Z');
		ev('Yesterday', '2026-02-28');
		ev('Tonight', '2026-03-01');
		ev('Later', '2026-03-20');
		ev('Sooner', '2026-03-05');
		const { upcoming, past } = listEvents(db, now);
		expect(upcoming.map((e) => e.name)).toEqual(['Tonight', 'Sooner', 'Later']);
		expect(past.map((e) => e.name)).toEqual(['Yesterday']);
	});

	it('eventsOn returns two same-day events in start order', () => {
		ev('Evening', '2026-04-04', '17:00');
		ev('Morning', '2026-04-04', '08:00');
		ev('Other day', '2026-04-05', '07:00');
		expect(eventsOn(db, '2026-04-04').map((e) => e.name)).toEqual(['Morning', 'Evening']);
	});

	it('taxFor uses the event override, else the default', () => {
		updateSettings(db, { ...BASE, taxMode: 'added', taxRateBps: 700 });
		const withRate = createEvent(db, { name: 'Fair', date: '2026-04-04', taxRateBps: 650 });
		const without = ev('Market', '2026-04-04');
		expect(taxFor(db, withRate.id)).toEqual({ mode: 'added', rateBps: 650 });
		expect(taxFor(db, without.id)).toEqual({ mode: 'added', rateBps: 700 });
		expect(taxFor(db, null)).toEqual({ mode: 'added', rateBps: 700 });
	});
});
