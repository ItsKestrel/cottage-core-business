import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { orders } from '../../src/lib/server/db/schema';
import { updateSettings } from '../../src/lib/server/settings';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { recordPayment } from '../../src/lib/server/orders/payments';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/orders/+page.server';

type Data = {
	orders: {
		salesText: string;
		refundsText: string;
		costText: string;
		expensesText: string;
		profitText: string;
	}[];
};

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const run = async (query: string) =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports/orders${query}`)
	})) as Data;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
});

it('shows Sales before refunds and Refunds as their own negative column', async () => {
	const card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
	const o = createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: '2026-11-25',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{
					kind: 'custom',
					description: 'Cake',
					qty: 1,
					priceCents: 2500,
					recipeId: null,
					taxable: true,
					discount: null
				}
			],
			status: 'confirmed'
		},
		null,
		NOON('2026-11-18')
	);
	const pay = (kind: 'payment' | 'refund', amountCents: number, paidOn: string) =>
		recordPayment(db, {
			orderId: o.id,
			kind,
			amountCents,
			paymentTypeId: card,
			paidOn,
			userId: null,
			now: NOON('2026-11-28')
		});
	pay('payment', 2500, '2026-11-25');
	pickUpOrder(db, o.id, null, NOON('2026-11-25'));
	db.update(orders).set({ costCents: 900 }).where(eq(orders.id, o.id)).run();
	pay('refund', 500, '2026-11-26');
	const data = await run('?p=week&d=2026-11-25');
	expect(data.orders).toEqual([
		expect.objectContaining({
			salesText: '$25.00',
			refundsText: '-$5.00',
			costText: '$9.00',
			expensesText: '$0.00',
			profitText: '$11.00'
		})
	]);
});
