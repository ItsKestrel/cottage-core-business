import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { recordPayment } from '../../src/lib/core/orders/payments';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/sales/+page.server';
import { load as loadOverview } from '../../src/routes/(app)/reports/+page.server';
import { openTestDb } from './helpers/db';

type Data = {
	tiles: { label: string; value: string; sub: string | null }[];
	bars: { key: string; href: string; boothCents: number; ordersCents: number; readout: string }[];
	channels: { label: string; href: string; salesText: string; countText: string }[];
	totalRow: { salesText: string; countText: string; averageText: string };
	topProducts: { label: string }[];
	csvHref: string;
	allProductsHref: string;
};

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const call = async (fn: unknown, path: string, query: string) =>
	await (fn as (e: { url: URL }) => unknown)({ url: new URL(`http://localhost${path}${query}`) });
const run = async (query: string) => (await call(load, '/reports/sales', query)) as Data;

let card: string;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

const sell = async (day: string, priceCents: number, qty = 1) => {
	const p = (
		await createProduct(db, {
			name: `P${priceCents}`,
			priceCents,
			taxable: true,
			forSale: true
		})
	).id;
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON(day),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p, qty, discount: null }],
		userId: null
	});
};

const pickedUpOrder = async (day: string, cents: number) => {
	const o = await createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: day,
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{
					kind: 'custom',
					description: 'Cake',
					qty: 1,
					priceCents: cents,
					recipeId: null,
					taxable: true,
					discount: null
				}
			],
			status: 'confirmed'
		},
		null,
		NOON(day)
	);
	await recordPayment(db, {
		orderId: o.id,
		kind: 'payment',
		amountCents: o.totalCents,
		paymentTypeId: card,
		paidOn: day,
		userId: null,
		now: NOON(day)
	});
	await pickUpOrder(db, o.id, null, NOON(day));
};

const Q = '?p=month&d=2026-11-01';

it('the Sales tile agrees with the Overview', async () => {
	await sell('2026-11-10', 1000);
	await pickedUpOrder('2026-11-12', 2500);
	const over = (await call(loadOverview, '/reports', Q)) as { salesText: string };
	const data = await run(Q);
	expect(data.tiles.map((t) => t.label)).toEqual([
		'Sales',
		'Number of sales',
		'Average sale',
		'Gross profit'
	]);
	expect(data.tiles[0].value).toBe(over.salesText);
	expect(data.tiles[0].value).toBe('$35.00');
	expect(data.tiles[1].value).toBe('2');
	expect(data.tiles[2].value).toBe('$17.50');
	expect(data.totalRow.salesText).toBe('$35.00');
});

it('links each channel row to its report with the period', async () => {
	const data = await run(Q);
	expect(data.channels.map((c) => [c.label, c.href])).toEqual([
		['Booth sales', '/reports/sales/booth?p=month&d=2026-11-01'],
		['Orders', '/reports/orders?p=month&d=2026-11-01']
	]);
	expect(data.allProductsHref).toBe('/reports/products?p=month&d=2026-11-01');
});

it('an empty period gives no average and zero sales', async () => {
	const data = await run(Q);
	expect(data.tiles[1].value).toBe('0');
	expect(data.tiles[2].value).toBe('—');
	expect(data.tiles[2].sub).toBeNull();
});

it('csvHref is the all-sales export for the period', async () => {
	expect((await run(Q)).csvHref).toBe('/reports/export/all-sales?p=month&d=2026-11-01');
});

it('the Day view has no bars; a month has a bar per day that links to the day', async () => {
	await sell('2026-11-10', 1000);
	expect((await run('?p=day&d=2026-11-10')).bars).toEqual([]);
	const bars = (await run(Q)).bars;
	expect(bars).toHaveLength(30);
	const b = bars.find((x) => x.key === '2026-11-10')!;
	expect(b.boothCents).toBe(1000);
	expect(b.href).toBe('/reports/sales?p=day&d=2026-11-10');
	expect(b.readout).toContain('booth $10.00 · orders $0.00');
});

it('a custom range has no change line', async () => {
	await sell('2026-11-10', 1000);
	const data = await run('?p=range&from=2026-11-01&to=2026-11-30');
	expect(data.tiles[0].sub).toBeNull();
	expect(data.tiles[1].sub).toBeNull();
});

it('the change lines compare with the previous period', async () => {
	await sell('2026-10-10', 1000);
	await sell('2026-11-10', 2000);
	const data = await run(Q);
	expect(data.tiles[0].sub).toBe('▲ 100% vs Oct');
	expect(data.tiles[1].sub).toBe('no change vs Oct');
	expect(data.tiles[2].sub).toBe('▲ 100% vs Oct');
});

it('top products list the best sellers by sales', async () => {
	await sell('2026-11-10', 1000);
	await sell('2026-11-11', 300);
	expect((await run(Q)).topProducts.map((p) => p.label)).toEqual(['P1000', 'P300']);
});
