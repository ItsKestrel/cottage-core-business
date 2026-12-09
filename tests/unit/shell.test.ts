import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { orders } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { createOrder } from '../../src/lib/core/orders/orders';
import { openOrderCount, shellData } from '../../src/lib/core/shell';
import { AREAS } from '../../src/lib/areas';
import { businessItems, countText, navFor } from '../../src/lib/nav';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, {
		businessName: 'Bakes',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
});

async function orderIn(status: string, n: number) {
	const p = await createProduct(db, {
		name: `Cookie ${n}`,
		priceCents: 300,
		taxable: false,
		forSale: true
	});
	const o = await createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: '2026-12-01',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }]
		},
		null,
		NOW
	);
	await db
		.update(orders)
		.set({ status: status as 'new' })
		.where(eq(orders.id, o.id))
		.run();
}

describe('openOrderCount', () => {
	it('counts new, confirmed, prepping and ready only', async () => {
		for (const [i, s] of [
			'new',
			'confirmed',
			'prepping',
			'ready',
			'picked_up',
			'cancelled'
		].entries())
			await orderIn(s, i);
		expect(await openOrderCount(db)).toBe(4);
		expect(await shellData(db, 'Owner', AREAS)).toEqual({
			businessName: 'Bakes',
			displayName: 'Owner',
			openOrders: 4,
			nav: navFor(AREAS)
		});
	});
});

describe('countText', () => {
	it('hides 0 and caps above 99', () => {
		expect(countText(0)).toBe('');
		expect(countText(4)).toBe('4');
		expect(countText(99)).toBe('99');
		expect(countText(100)).toBe('99+');
	});
});

describe('menu', () => {
	it('has no Sales item: Booth sales live under Reports', () => {
		expect(businessItems.map((i) => i.href)).not.toContain('/sales');
	});
	it('has no Events item: events live in the Calendar', () => {
		expect(businessItems.map((i) => i.href)).not.toContain('/events');
		expect(businessItems.map((i) => i.href)).toContain('/calendar');
	});
});
