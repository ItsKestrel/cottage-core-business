import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/+page.server';

it('returns server-formatted money strings alongside the cents', async () => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	const data = (await (load as unknown as () => unknown)()) as Record<string, unknown>;
	expect(data).toMatchObject({
		salesCents: 0,
		expensesCents: 0,
		netCents: 0,
		salesText: '$0.00',
		expensesText: '$0.00',
		netText: '$0.00'
	});
});
