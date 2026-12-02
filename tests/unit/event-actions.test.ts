import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createEvent, getEvent, listEvents } from '../../src/lib/server/events/events';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as newActions } from '../../src/routes/(app)/events/new/+page.server';
import { actions as pageActions } from '../../src/routes/(app)/events/[id]/+page.server';
import { actions as editActions } from '../../src/routes/(app)/events/[id]/edit/+page.server';

type Fn = (e: unknown) => Promise<any>;
const post = (fn: unknown, values: Record<string, string>, id?: string) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)({
		request: new Request('http://localhost/events', { method: 'POST', body: fd }),
		params: { id }
	});
};
const redirected = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		if (isRedirect(e)) return e.location;
		throw e;
	}
	throw new Error('did not redirect');
};

beforeEach(() => {
	db = openDb(':memory:');
});

describe('event actions', () => {
	it('creates an event with a 6.5% override', async () => {
		await redirected(
			post(newActions.default, {
				name: 'Farmers market',
				date: '2026-05-02',
				startTime: '08:00',
				endTime: '13:00',
				boothFee: '$25',
				taxRatePercent: '6.5'
			})
		);
		const e = [...listEvents(db, new Date('2026-01-01')).upcoming][0];
		expect(e).toMatchObject({ name: 'Farmers market', taxRateBps: 650, boothFeeCents: 2500 });
	});

	it('refuses an end before the start', async () => {
		const r = await post(newActions.default, {
			name: 'Fair',
			date: '2026-05-02',
			startTime: '13:00',
			endTime: '08:00'
		});
		expect(r.status).toBe(400);
		expect(r.data.fields.endTime).toBe('End must be after start');
		expect(listEvents(db, new Date('2026-01-01')).upcoming).toHaveLength(0);
	});

	it('refuses a tax rate over 25% and a blank name', async () => {
		const r = await post(newActions.default, { name: ' ', date: '', taxRatePercent: '30' });
		expect(r.data.fields).toMatchObject({
			name: 'Enter a name',
			date: 'Enter a date',
			taxRate: 'Tax rate must be 0 to 25%'
		});
	});

	it('edits and archives', async () => {
		const e = createEvent(db, { name: 'Old', date: '2026-05-02', taxRateBps: 650 });
		expect(
			await redirected(post(editActions.default, { name: 'New', date: '2026-05-03' }, e.id))
		).toBe(`/events/${e.id}`);
		expect(getEvent(db, e.id)).toMatchObject({ name: 'New', taxRateBps: null });
		await redirected(Promise.resolve().then(() => post(pageActions.archive, {}, e.id)));
		expect(getEvent(db, e.id)!.archivedAt).not.toBeNull();
	});
});
