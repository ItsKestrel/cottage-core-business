import { openDb, type AppDb } from '../../src/lib/server/db';
import { recipes } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createEvent } from '../../src/lib/core/events/events';
import { createOrder } from '../../src/lib/core/orders/orders';
import { backLabel } from '../../src/lib/core/back-label';
import { safeBack, withBack } from '../../src/lib/back-link';

describe('safeBack', () => {
	it.each(['/recipes/abc', '/orders/x?tab=1', '/'])('accepts %s', (p) => {
		expect(safeBack(p)).toBe(p);
	});
	it.each(['https://x', '//x', '/\\x', 'javascript:x', '', null])('rejects %s', (p) => {
		expect(safeBack(p)).toBeNull();
	});
});

describe('withBack', () => {
	it('keeps existing params', () => {
		expect(withBack('/make/r1/session?from=scratch', '/orders/o1')).toBe(
			'/make/r1/session?from=scratch&back=%2Forders%2Fo1'
		);
	});
	it('starts the query when there is none', () => {
		expect(withBack('/make/r1', '/')).toBe('/make/r1?back=%2F');
	});
});

describe('backLabel', () => {
	let db: AppDb;
	beforeEach(async () => {
		db = openDb(':memory:');
		await updateSettings(db, {
			businessName: 'Bakes',
			currency: 'USD',
			timezone: 'UTC',
			taxMode: 'added',
			taxRateBps: 0
		});
	});

	it('names a recipe', () => {
		db.insert(recipes)
			.values({
				id: 'r1',
				name: 'Sugar cookies',
				nameKey: 'sugar cookies',
				yieldCount: 12,
				createdAt: 1,
				updatedAt: 1
			})
			.run();
		expect(backLabel(db, '/recipes/r1')).toBe('Sugar cookies');
	});
	it('names an order', async () => {
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-01',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'custom',
						description: 'Cake',
						qty: 1,
						priceCents: 500,
						recipeId: null,
						taxable: false,
						discount: null
					}
				]
			},
			null,
			Date.UTC(2026, 10, 27)
		);
		expect(backLabel(db, `/orders/${o.id}`)).toBe(`#${o.number} Jane Doe`);
	});
	it('names an event, ignoring the query string', async () => {
		const e = await createEvent(db, { name: 'Saturday Farmers Market', date: '2026-12-05' });
		expect(backLabel(db, `/events/${e.id}?tab=plan`)).toBe('Saturday Farmers Market');
		expect(backLabel(db, '/events/nope?tab=plan')).toBe('Make');
	});
	it('names fixed pages', () => {
		expect(backLabel(db, '/')).toBe('Home');
		expect(backLabel(db, '/calendar')).toBe('Calendar');
		expect(backLabel(db, '/orders')).toBe('Orders');
		expect(backLabel(db, '/make')).toBe('Make');
	});
	it('falls back to Make', () => {
		expect(backLabel(db, '/nowhere')).toBe('Make');
		expect(backLabel(db, '/recipes/missing')).toBe('Make');
		expect(backLabel(db, '/orders/missing')).toBe('Make');
	});
});
