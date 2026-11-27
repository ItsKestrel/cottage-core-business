import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createEvent } from '../../src/lib/server/events/events';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { getSale, recordSale } from '../../src/lib/server/selling/sales';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import * as list from '../../src/routes/(app)/sales/+page.server';
import * as detail from '../../src/routes/(app)/sales/[id]/+page.server';

type Fn = (e: unknown) => Promise<any> | any;
let cookie: string;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true }).id;
	addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
	card = listPaymentTypes(db).find((p) => p.label === 'Card')!.id;
});

function sell(qty: number, eventId: string | null = null) {
	return recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: Date.now(),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: cookie, qty, discount: null }],
		userId: null
	});
}

const load = (url = 'http://localhost/sales') =>
	(list.load as unknown as Fn)({ url: new URL(url) });
const loadOne = (id: string) => (detail.load as unknown as Fn)({ params: { id } });
const act = (name: 'void' | 'event', id: string, fields: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	return (detail.actions as Record<string, Fn>)[name]({
		request: new Request(`http://localhost/sales/${id}`, { method: 'POST', body: fd }),
		params: { id }
	});
};

describe('sales pages', () => {
	it("lists today's sales with a day total", async () => {
		sell(1);
		sell(2);
		const data = await load();
		expect(data.rows).toHaveLength(2);
		expect(data.rows[0]).toMatchObject({ payment: 'Card' });
		expect(data.rows.map((r: { items: string }) => r.items).sort()).toEqual([
			'1 x Cookie',
			'2 x Cookie'
		]);
		expect(data.dayTotalText).toBe('$9.00');
		expect(data.count).toBe(2);
		// Tax off: one plain total, the same basis as Home.
		expect(data.dayTax).toBeNull();
	});

	it('with tax on, the day total says so and shows the tax and the before-tax total', async () => {
		updateSettings(db, { taxMode: 'added', taxRateBps: 1000 });
		const taxed = createProduct(db, {
			name: 'Pie',
			priceCents: 1000,
			taxable: true,
			forSale: true
		});
		recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: taxed.id, qty: 1, discount: null }],
			userId: null
		});
		sell(1);
		const data = await load();
		expect(data.dayTotalText).toBe('$14.00');
		expect(data.dayTax).toEqual({ taxText: '$1.00', beforeTaxText: '$13.00' });
	});

	it("changes a sale's event", async () => {
		const s = sell(1);
		const ev = createEvent(db, { name: 'Farmers market', date: '2026-11-27' });
		await act('event', s.id, { eventId: ev.id });
		expect(getSale(db, s.id)!.eventId).toBe(ev.id);
		expect((await loadOne(s.id)).eventId).toBe(ev.id);
		await act('event', s.id, { eventId: '' });
		expect(getSale(db, s.id)!.eventId).toBeNull();
	});

	it('voids a sale with a reason', async () => {
		const s = sell(3);
		const refused = await act('void', s.id, { reason: ' ' });
		expect(refused.status).toBe(400);
		expect(getSale(db, s.id)!.voidedAt).toBeNull();
		await act('void', s.id, { reason: 'Rang up twice' });
		expect(getSale(db, s.id)).toMatchObject({ voidReason: 'Rang up twice' });
		expect(getSale(db, s.id)!.voidedAt).not.toBeNull();
		const data = await load();
		expect(data.dayTotalText).toBe('$0.00');
		expect(data.rows[0].voided).toBe(true);
	});

	it('shows costs on the detail page', async () => {
		const s = sell(2);
		const d = await loadOne(s.id);
		expect(d.lines[0]).toMatchObject({
			listText: '$3.00',
			chargedText: '$6.00',
			costText: '$2.40'
		});
	});
});
