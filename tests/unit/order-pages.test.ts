import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createProduct, updateProduct } from '../../src/lib/server/products/products';
import { createOrder, getOrder, setStatusByHand } from '../../src/lib/server/orders/orders';
import { findOrCreateCustomer } from '../../src/lib/server/orders/customers';
import { updateSettings } from '../../src/lib/server/settings';
import { daysAway, dueText, ordinal, timeText } from '../../src/lib/order-text';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as newActions } from '../../src/routes/(app)/orders/new/+page.server';
import {
	actions as editActions,
	load as editLoad
} from '../../src/routes/(app)/orders/[id]/edit/+page.server';
import {
	actions as orderActions,
	load as orderLoad
} from '../../src/routes/(app)/orders/[id]/+page.server';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { GET as customersGet } from '../../src/routes/(app)/orders/customers/+server';

type Fn = (e: unknown) => Promise<any>;
const post = (fn: unknown, fd: FormData, id?: string) =>
	(fn as Fn)({
		request: new Request('http://localhost/orders', { method: 'POST', body: fd }),
		params: { id },
		locals: { user: null }
	});
const redirected = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		if (isRedirect(e)) return e.location;
		throw e;
	}
	throw new Error('did not redirect');
};

const NOW = Date.UTC(2026, 10, 27, 12);
let cookie: string;
beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, {
		name: 'Cookie',
		priceCents: 300,
		taxable: false,
		forSale: false
	}).id;
});

const header = (fd: FormData, over: Record<string, string> = {}) => {
	const v = { customerName: 'Jane Doe', dueDate: '2026-12-13', fulfilment: 'pickup', ...over };
	for (const [k, val] of Object.entries(v)) fd.set(k, val);
	return fd;
};
const addLine = (fd: FormData, l: Record<string, string>) => {
	for (const k of ['id', 'kind', 'productId', 'description', 'qty', 'price', 'recipeId', 'taxable'])
		fd.append(`line.${k}`, l[k] ?? '');
};

describe('order page actions', () => {
	it('New order saves and goes to the order, or to Payments for a deposit', async () => {
		const fd = header(new FormData(), { status: 'confirmed' });
		addLine(fd, { kind: 'product', productId: cookie, qty: '2', price: '3.00', taxable: '0' });
		const to = await redirected(post(newActions.default, fd));
		const id = to.split('/').pop()!;
		expect(getOrder(db, id, '2026-11-27')).toMatchObject({ status: 'confirmed', totalCents: 600 });

		const fd2 = header(new FormData());
		fd2.set('then', 'deposit');
		expect(await redirected(post(newActions.default, fd2))).toMatch(
			/\/orders\/[^/]+\?tab=payments$/
		);
	});

	it('refuses a missing name with the field named', async () => {
		const r = await post(newActions.default, header(new FormData(), { customerName: '' }));
		expect(r.status).toBe(400);
		expect(r.data.fields.customer).toBeTruthy();
	});

	it('editing round-trips each line id, so a kept line keeps its saved price', async () => {
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: cookie, qty: 2, discount: null }]
			},
			null,
			NOW
		);
		updateProduct(db, cookie, {
			name: 'Big cookie',
			priceCents: 500,
			taxable: true,
			forSale: true
		});
		const data = (editLoad as unknown as Fn)({
			params: { id: o.id },
			url: new URL(`http://localhost/orders/${o.id}/edit?step=items`)
		}) as unknown as Awaited<ReturnType<Fn>>;
		expect(data.step).toBe(1);
		const line = data.values.lines[0];
		expect(line).toMatchObject({ description: 'Cookie', price: '3.00', qty: '2' });
		expect(line.id).toBeTruthy();

		const fd = header(new FormData());
		addLine(fd, { ...line, qty: '3', taxable: line.taxable ? '1' : '0' });
		expect(await redirected(post(editActions.default, fd, o.id))).toBe(`/orders/${o.id}`);
		const after = getOrder(db, o.id, '2026-11-27')!;
		expect(after.lines[0]).toMatchObject({
			description: 'Cookie',
			listPriceCents: 300,
			qty: 3,
			taxable: false
		});
		expect(after.totalCents).toBe(900);
	});

	it('sets a status by hand, picks up, and moves back from Picked up', async () => {
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: []
			},
			null,
			NOW
		);
		const fd = new FormData();
		fd.set('status', 'prepping');
		expect(await post(orderActions.status, fd, o.id)).toEqual({ success: true });
		expect(getOrder(db, o.id, '2026-11-27')).toMatchObject({
			status: 'prepping',
			statusAuto: false
		});
		const bad = new FormData();
		bad.set('status', 'picked_up');
		expect((await post(orderActions.status, bad, o.id)).status).toBe(400);
		expect(getOrder(db, o.id, '2026-11-27')!.status).toBe('prepping');
		expect(await post(orderActions.pickup, new FormData(), o.id)).toEqual({ success: true });
		expect(getOrder(db, o.id, '2026-11-27')!.status).toBe('picked_up');
		// A second tap (another tab) is refused, not doubled.
		expect((await post(orderActions.pickup, new FormData(), o.id)).status).toBe(400);
		const back = new FormData();
		back.set('status', 'ready');
		expect(await post(orderActions.status, back, o.id)).toEqual({ success: true });
		expect(getOrder(db, o.id, '2026-11-27')).toMatchObject({ status: 'ready', pickedUpAt: null });
		expect(() => setStatusByHand(db, o.id, 'confirmed')).not.toThrow();
	});

	it('the Picked up sheet warns of short stock and says Delivered for a delivery', async () => {
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'delivery',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: cookie, qty: 3, discount: null }]
			},
			null,
			NOW
		);
		const pickup = async () =>
			(
				(await (orderLoad as unknown as Fn)({
					params: { id: o.id },
					url: new URL(`http://localhost/orders/${o.id}`)
				})) as { pickup: any }
			).pickup;
		expect(await pickup()).toEqual({
			shortages: ['Only 0 Cookie in stock; this takes 3 (stock goes to -3)'],
			doneText: 'Delivered'
		});
		expect(await post(orderActions.pickup, new FormData(), o.id)).toEqual({ success: true });
		expect((await pickup()).shortages).toEqual([]);
	});

	it('the Kitchen tab shows batches and short ingredients, and saves batches typed', async () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(db, {
			itemId: flour,
			qtyBase: 600,
			unitCostCents: 1,
			occurredAt: NOW,
			userId: null
		});
		const recipe = saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookies',
				yieldCount: '30',
				stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '500' })]
			})
		);
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'custom',
						description: 'Cookies',
						qty: 44,
						priceCents: 100,
						recipeId: recipe,
						taxable: false,
						discount: null
					}
				]
			},
			null,
			NOW
		);
		const kitchen = async () =>
			(
				(await (orderLoad as unknown as Fn)({
					params: { id: o.id },
					url: new URL(`http://localhost/orders/${o.id}?tab=kitchen`)
				})) as { kitchen: any }
			).kitchen;
		expect(await kitchen()).toEqual({
			recipes: [
				{
					recipeId: recipe,
					recipeName: 'Sugar cookies',
					text: '44 cookies; 16 extra go to stock',
					batches: '2',
					unknownSize: false,
					madeText: '0 of 2 made',
					covered: false,
					makeHref: `/make/${recipe}/session?from=scratch&batches=2&order=${o.id}`
				}
			],
			made: [],
			ingredients: [
				{
					itemId: flour,
					itemName: 'Flour',
					amountText: '1000 g',
					onHandText: '600 g',
					shortText: 'short 400 g'
				}
			],
			warnings: [],
			shortCount: 1
		});
		const typed = (v: string) => {
			const fd = new FormData();
			fd.set('recipeId', recipe);
			fd.set('batches', v);
			return post(orderActions.batches, fd, o.id);
		};
		expect(await typed('1 1/2')).toEqual({ success: true });
		expect((await kitchen()).recipes[0]).toMatchObject({
			batches: '1.5',
			text: '44 cookies; 1 extra goes to stock'
		});
		expect((await typed('0')).status).toBe(400);
		expect((await typed('lots')).status).toBe(400);
		expect(await typed('')).toEqual({ success: true });
		expect((await kitchen()).recipes[0].batches).toBe('2');
	});

	it('suggests past customers as JSON', async () => {
		findOrCreateCustomer(db, { name: 'Jane Doe', phone: '555-0142', email: 'j@x.com' }, NOW);
		const r = await (customersGet as unknown as Fn)({
			url: new URL('http://localhost/orders/customers?q=jan')
		});
		const body = await r.json();
		expect(body.customers).toEqual([
			{ name: 'Jane Doe', phone: '555-0142', email: 'j@x.com', notes: '', lastOrderText: '' }
		]);
	});
});

describe('order words', () => {
	it('reads times, due dates, days away and ordinals', () => {
		expect(timeText('14:00')).toBe('2:00 PM');
		expect(timeText('00:30')).toBe('12:30 AM');
		expect(timeText('12:00')).toBe('12:00 PM');
		expect(dueText({ dueDate: '2026-12-13', dueTime: '14:00', fulfilment: 'pickup' })).toBe(
			'Sun, Dec 13 · 2:00 PM · Pickup'
		);
		expect(dueText({ dueDate: '2026-12-13', dueTime: null, fulfilment: 'delivery' })).toBe(
			'Sun, Dec 13 · Delivery'
		);
		expect(daysAway('2026-12-07', '2026-11-27')).toBe('in 10 days');
		expect(daysAway('2026-11-28', '2026-11-27')).toBe('tomorrow');
		expect(daysAway('2026-11-24', '2026-11-27')).toBe('3 days ago');
		expect(['1st', '2nd', '3rd', '4th', '11th', '22nd'].join()).toBe(
			[1, 2, 3, 4, 11, 22].map(ordinal).join()
		);
	});
});
