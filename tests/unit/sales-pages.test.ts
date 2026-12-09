import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createEvent } from '../../src/lib/core/events/events';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { getSale, recordSale } from '../../src/lib/core/selling/sales';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import * as list from '../../src/routes/(app)/sales/+page.server';
import * as old from '../../src/routes/(app)/sales/[id]/+page.server';
import * as detail from '../../src/routes/(app)/reports/sales/booth/[id]/+page.server';
import { openTestDb } from './helpers/db';

type Fn = (e: unknown) => Promise<any> | any;
let cookie: string;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	cookie = (await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true })).id;
	await addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
	card = (await listPaymentTypes(db)).find((p) => p.label === 'Card')!.id;
});

async function sell(qty: number, eventId: string | null = null) {
	return await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: Date.now(),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: cookie, qty, discount: null }],
		userId: null
	});
}

const loadOne = (id: string, url = `http://localhost/reports/sales/booth/${id}`) =>
	(detail.load as unknown as Fn)({ params: { id }, url: new URL(url) });
/** The status and target of the redirect a loader throws. */
const redirectOf = async (fn: () => unknown) => {
	try {
		await fn();
	} catch (e) {
		return e as { status: number; location: string };
	}
	throw new Error('no redirect');
};
const act = (name: 'void' | 'event', id: string, fields: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	return (detail.actions as Record<string, Fn>)[name]({
		request: new Request(`http://localhost/reports/sales/booth/${id}`, {
			method: 'POST',
			body: fd
		}),
		params: { id }
	});
};

describe('sales pages', () => {
	it('the old Sales list redirects to Booth sales, keeping a date', async () => {
		const go = (url: string) =>
			redirectOf(() => (list.load as unknown as Fn)({ url: new URL(url) }));
		expect(await go('http://localhost/sales')).toMatchObject({
			status: 308,
			location: '/reports/sales/booth'
		});
		expect(await go('http://localhost/sales?date=2026-11-28')).toMatchObject({
			status: 308,
			location: '/reports/sales/booth?p=day&d=2026-11-28'
		});
		expect(await go('http://localhost/sales?date=nonsense')).toMatchObject({
			location: '/reports/sales/booth'
		});
	});

	it('the old sale page redirects to the new one', async () => {
		expect(await redirectOf(() => (old.load as unknown as Fn)({ params: { id: 'abc' } }))).toMatchObject({
			status: 308,
			location: '/reports/sales/booth/abc'
		});
	});

	it('backHref passes the period through, or goes to the sale day', async () => {
		const s = await sell(1);
		const day = new Date().toISOString().slice(0, 10);
		expect((await loadOne(s.id)).backHref).toBe(`/reports/sales/booth?p=day&d=${day}`);
		const base = `http://localhost/reports/sales/booth/${s.id}`;
		expect((await loadOne(s.id, `${base}?p=month&d=2026-11-01`)).backHref).toBe(
			'/reports/sales/booth?p=month&d=2026-11-01'
		);
		expect((await loadOne(s.id, `${base}?p=range&from=2026-11-01&to=2026-11-20`)).backHref).toBe(
			'/reports/sales/booth?p=range&from=2026-11-01&to=2026-11-20'
		);
	});

	it('backHref passes the list filters back', async () => {
		const s = await sell(1);
		const url = `http://localhost/reports/sales/booth/${s.id}?p=month&d=2026-11-01&q=a&pay=Cash&event=none`;
		expect((await loadOne(s.id, url)).backHref).toBe(
			'/reports/sales/booth?p=month&d=2026-11-01&q=a&pay=Cash&event=none'
		);
	});

	describe('subtitle', () => {
		afterEach(() => vi.useRealTimers());
		const soldAt = Date.UTC(2026, 10, 28, 10, 42);
		async function sellAt(eventId: string | null) {
			return await recordSale(db, {
				id: crypto.randomUUID(),
				occurredAt: soldAt,
				eventId,
				paymentTypeId: card,
				saleDiscount: null,
				lines: [{ kind: 'product', productId: cookie, qty: 1, discount: null }],
				userId: null
			});
		}
		it('has the time, event and payment, and no year in the current year', async () => {
			vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1, 12) });
			const ev = await createEvent(db, { name: 'Farmers Market', date: '2026-11-28' });
			expect((await loadOne((await sellAt(ev.id)).id)).subtitle).toBe(
				'Sat Nov 28, 10:42 AM · Farmers Market · Card'
			);
			expect((await loadOne((await sellAt(null)).id)).subtitle).toBe('Sat Nov 28, 10:42 AM · Card');
		});
		it('adds the year when it is not the current year', async () => {
			vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 5, 12) });
			expect((await loadOne((await sellAt(null)).id)).subtitle).toBe('Sat Nov 28, 2026, 10:42 AM · Card');
		});
	});

	it('shows tiles for a taxed sale', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 1000 });
		const pie = await createProduct(db, { name: 'Pie', priceCents: 1000, taxable: true, forSale: true });
		await addStockByHand(db, {
			productId: pie.id,
			qty: 5,
			unitCostCents: 400,
			frozen: false,
			occurredAt: Date.now() - 60_000,
			userId: null
		});
		const s = await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: pie.id, qty: 1, discount: null }],
			userId: null
		});
		const d = await loadOne(s.id);
		expect(d.tiles).toEqual([
			{ label: 'Total', value: '$11.00', sub: 'incl. $1.00 tax', pill: null },
			{ label: 'Items', value: '1', sub: '1 product', pill: null },
			{ label: 'Gross profit', value: '$6.00', sub: 'cost $4.00', pill: null }
		]);
		expect(d.lines[0]).toEqual({
			id: expect.any(String),
			description: 'Pie',
			qty: 1,
			priceText: '$10.00',
			discountText: '—',
			chargedText: '$10.00',
			costText: '$4.00'
		});
		expect(d.taxText).toBe('$1.00');
		expect(d.discountText).toBeNull();
	});

	it('shows the Cost incomplete pill and no profit when a cost is missing', async () => {
		const free = await createProduct(db, {
			name: 'Free',
			priceCents: 200,
			taxable: false,
			forSale: true
		});
		const s = await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: free.id, qty: 2, discount: null }],
			userId: null
		});
		const d = await loadOne(s.id);
		expect(d.tiles[0]).toEqual({ label: 'Total', value: '$4.00', sub: null, pill: null });
		expect(d.tiles[2]).toMatchObject({
			label: 'Gross profit',
			value: '—',
			pill: 'Cost incomplete'
		});
	});

	it('marks a voided sale', async () => {
		const s = await sell(1);
		expect((await loadOne(s.id)).voided).toBe(false);
		await act('void', s.id, { reason: 'Oops' });
		expect(await loadOne(s.id)).toMatchObject({ voided: true, voidReason: 'Oops' });
	});

	it("changes a sale's event", async () => {
		const s = await sell(1);
		const ev = await createEvent(db, { name: 'Farmers market', date: '2026-11-27' });
		await act('event', s.id, { eventId: ev.id });
		expect((await getSale(db, s.id))!.eventId).toBe(ev.id);
		expect((await loadOne(s.id)).eventId).toBe(ev.id);
		await act('event', s.id, { eventId: '' });
		expect((await getSale(db, s.id))!.eventId).toBeNull();
	});

	it('voids a sale with a reason', async () => {
		const s = await sell(3);
		const refused = await act('void', s.id, { reason: ' ' });
		expect(refused.status).toBe(400);
		expect((await getSale(db, s.id))!.voidedAt).toBeNull();
		await act('void', s.id, { reason: 'Rang up twice' });
		expect(await getSale(db, s.id)).toMatchObject({ voidReason: 'Rang up twice' });
		expect((await getSale(db, s.id))!.voidedAt).not.toBeNull();
	});

	it('shows costs on the detail page', async () => {
		const s = await sell(2);
		const d = await loadOne(s.id);
		expect(d.lines[0]).toMatchObject({
			priceText: '$3.00',
			chargedText: '$6.00',
			costText: '$2.40'
		});
	});
});
