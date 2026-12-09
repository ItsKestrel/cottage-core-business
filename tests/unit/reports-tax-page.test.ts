import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/tax/+page.server';
import { openTestDb } from './helpers/db';

const run = async (query: string) =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports/tax${query}`)
	})) as { discountText: string; showOnlyOff: boolean };

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC', taxMode: 'off' });
});

it("shows the period's total discount, even with tax off", async () => {
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 500,
		taxable: false,
		forSale: true
	});
	const card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: new Date('2026-11-24T14:30:00Z').getTime(),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: { kind: 'amount', cents: 150 },
		lines: [{ kind: 'product', productId: p.id, qty: 2, discount: null }],
		userId: null
	});
	expect(await run('?p=week&d=2026-11-25')).toMatchObject({
		showOnlyOff: true,
		discountText: '$1.50'
	});
	expect(await run('?p=week&d=2026-12-02')).toMatchObject({ discountText: '$0.00' });
});
