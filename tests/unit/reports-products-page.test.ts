import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

const productSales = vi.fn();
vi.mock('../../src/lib/core/reports/products', () => ({
	productSales: (...a: unknown[]) => productSales(...a)
}));

import { load } from '../../src/routes/(app)/reports/products/+page.server';
import { openTestDb } from './helpers/db';

type Data = {
	sort: string;
	extra: string;
	prevHref: string;
	products: { id: string; href: string; salesText: string; marginText: string }[];
};

const run = async (query: string) =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports/products${query}`)
	})) as Data;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	productSales.mockReset();
	productSales.mockReturnValue([
		{
			productId: 'p1',
			name: 'Bread',
			sold: 3,
			salesCents: 1500,
			cogsCents: 500,
			grossProfitCents: 1000,
			marginPct: 67,
			costsMissing: false
		}
	]);
});

it('sort=units orders by sold', async () => {
	const d = await run('?sort=units');
	expect(productSales.mock.calls[0][2]).toBe('units');
	expect(d.sort).toBe('units');
	expect(d.extra).toBe('sort=units');
	expect(d.prevHref).toContain('sort=units');
	expect(d.products[0]).toMatchObject({
		href: '/products/p1',
		salesText: '$15.00',
		marginText: '67%'
	});
});

it('an invalid sort falls back to profit', async () => {
	const d = await run('?sort=bogus');
	expect(productSales.mock.calls[0][2]).toBe('profit');
	expect(d.sort).toBe('profit');
});
