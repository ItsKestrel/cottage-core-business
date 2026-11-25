import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createItem } from '../../src/lib/server/inventory/items';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/+page.server';

const run = async () => (await (load as unknown as () => unknown)()) as Record<string, unknown>;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

it('returns server-formatted money strings alongside the cents', async () => {
	expect(await run()).toMatchObject({
		salesCents: 0,
		expensesCents: 0,
		netCents: 0,
		salesText: '$0.00',
		expensesText: '$0.00',
		netText: '$0.00'
	});
});

it('reports no items and nothing running low on a fresh database', async () => {
	expect(await run()).toMatchObject({ hasItems: false, runningLowCount: 0, runningLow: [] });
});

it('lists low items for the Running low card', async () => {
	createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb',
		minimum: 10
	});
	const data = (await run()) as {
		hasItems: boolean;
		runningLowCount: number;
		runningLow: { id: string; name: string; onHandText: string; minimumText: string }[];
	};
	expect(data.hasItems).toBe(true);
	expect(data.runningLowCount).toBe(1);
	expect(data.runningLow[0]).toMatchObject({
		name: 'Flour',
		onHandText: '0 lb',
		minimumText: '10 lb'
	});
});
