import { isRedirect } from '@sveltejs/kit';
import { createProduct, updateProduct } from '../../src/lib/core/products/products';
import { createOrder, getOrder, setStatusByHand } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { findOrCreateCustomer } from '../../src/lib/core/orders/customers';
import { updateSettings } from '../../src/lib/core/settings';
import { balanceText, daysAway, dueText, ordinal, timeText } from '../../src/lib/order-text';
import { formatMoney } from '../../src/lib/money';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { addStockByHand } from '../../src/lib/core/products/stock';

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
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { cancelOrder, recordPayment } from '../../src/lib/core/orders/payments';
import { load as listLoad } from '../../src/routes/(app)/orders/+page.server';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { encodeFlash } from '../../src/lib/backend/flash';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { GET as customersGet } from '../../src/routes/(app)/orders/customers/+server';
import { openDb, type AppDb } from '../../src/lib/server/db';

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
const noCookies = { get: () => undefined, delete: () => {} };
let cookie: string;
beforeEach(async () => {
	db = openDb(':memory:');
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = (
		await createProduct(db, {
			name: 'Cookie',
			priceCents: 300,
			taxable: false,
			forSale: false
		})
	).id;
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
		expect(await getOrder(db, id, '2026-11-27')).toMatchObject({
			status: 'confirmed',
			totalCents: 600
		});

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
		const o = await createOrder(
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
		await updateProduct(db, cookie, {
			name: 'Big cookie',
			priceCents: 500,
			taxable: true,
			forSale: true
		});
		const data = (await (editLoad as unknown as Fn)({
			params: { id: o.id },
			url: new URL(`http://localhost/orders/${o.id}/edit?step=items`)
		})) as unknown as Awaited<ReturnType<Fn>>;
		expect(data.step).toBe(1);
		const line = data.values.lines[0];
		expect(line).toMatchObject({ description: 'Cookie', price: '3.00', qty: '2' });
		expect(line.id).toBeTruthy();

		const fd = header(new FormData());
		addLine(fd, { ...line, qty: '3', taxable: line.taxable ? '1' : '0' });
		expect(await redirected(post(editActions.default, fd, o.id))).toBe(`/orders/${o.id}`);
		const after = (await getOrder(db, o.id, '2026-11-27'))!;
		expect(after.lines[0]).toMatchObject({
			description: 'Cookie',
			listPriceCents: 300,
			qty: 3,
			taxable: false
		});
		expect(after.totalCents).toBe(900);
	});

	it('sets a status by hand, picks up, and moves back from Picked up', async () => {
		const o = await createOrder(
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
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			status: 'prepping',
			statusAuto: false
		});
		const bad = new FormData();
		bad.set('status', 'picked_up');
		expect((await post(orderActions.status, bad, o.id)).status).toBe(400);
		expect((await getOrder(db, o.id, '2026-11-27'))!.status).toBe('prepping');
		expect(await post(orderActions.pickup, new FormData(), o.id)).toEqual({ success: true });
		expect((await getOrder(db, o.id, '2026-11-27'))!.status).toBe('picked_up');
		// A second tap (another tab) is refused, not doubled.
		expect((await post(orderActions.pickup, new FormData(), o.id)).status).toBe(400);
		const back = new FormData();
		back.set('status', 'ready');
		expect(await post(orderActions.status, back, o.id)).toEqual({ success: true });
		expect(await getOrder(db, o.id, '2026-11-27')).toMatchObject({
			status: 'ready',
			pickedUpAt: null
		});
		await setStatusByHand(db, o.id, 'confirmed');
	});

	it('the Picked up sheet warns of short stock and says Delivered for a delivery', async () => {
		const o = await createOrder(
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
					cookies: noCookies,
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

	it('the order page shows what a pack for it left, read from the backend flash, once', async () => {
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: cookie, qty: 3, discount: null }]
			},
			null,
			NOW
		);
		// The pack action stores it through the backend: the value carries the path it is for.
		const note = JSON.stringify({
			message: 'Packed 2 · 2 set aside',
			warnings: ['Short on flour']
		});
		const jar = new Map([['order-flash', encodeFlash(note, '/orders')]]);
		const deleted: { name: string; opts: unknown }[] = [];
		const cookies = {
			get: (n: string) => jar.get(n),
			delete: (n: string, opts: unknown) => {
				jar.delete(n);
				deleted.push({ name: n, opts });
			}
		};
		const open = async () =>
			(await (orderLoad as unknown as Fn)({
				cookies,
				params: { id: o.id },
				url: new URL(`http://localhost/orders/${o.id}`)
			})) as { packed: unknown };
		expect((await open()).packed).toEqual({
			message: 'Packed 2 · 2 set aside',
			warnings: ['Short on flour']
		});
		expect(jar.has('order-flash')).toBe(false);
		expect(deleted).toEqual([{ name: 'order-flash', opts: { path: '/' } }]);
		expect((await open()).packed).toBeNull();
		// A note for another part of the app is left for its own page.
		jar.set('order-flash', encodeFlash(note, '/package'));
		expect((await open()).packed).toBeNull();
		expect(jar.has('order-flash')).toBe(true);
	});

	it('the Kitchen tab shows batches and short ingredients, and saves batches typed', async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(db, {
			itemId: flour,
			qtyBase: 600,
			unitCostCents: 1,
			occurredAt: NOW,
			userId: null
		});
		const recipe = await saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookies',
				yieldCount: '30',
				stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '500' })]
			})
		);
		const o = await createOrder(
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
					cookies: noCookies,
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
					makeHref: `/make/${recipe}/session?from=scratch&batches=2&order=${o.id}&back=${encodeURIComponent(`/orders/${o.id}`)}`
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
			allSetAside: false,
			extras: [],
			extraChoices: expect.any(Array),
			shortCount: 1
		});
		const typed = async (v: string) => {
			const fd = new FormData();
			fd.set('recipeId', recipe);
			fd.set('batches', v);
			return await post(orderActions.batches, fd, o.id);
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

	it('the Kitchen tab counts what is still to make, and nothing once the order is closed', async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(db, {
			itemId: flour,
			qtyBase: 800,
			unitCostCents: 1,
			occurredAt: NOW,
			userId: null
		});
		const recipe = await saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookies',
				yieldCount: '30',
				stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '500' })]
			})
		);
		const lastStage = (await getRecipe(db, recipe))!.stages.at(-1)!.id;
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				status: 'confirmed',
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
					cookies: noCookies,
					params: { id: o.id },
					url: new URL(`http://localhost/orders/${o.id}?tab=kitchen`)
				})) as { kitchen: any }
			).kitchen;
		// 2 batches need 1000 g with 800 g on hand: short.
		expect((await kitchen()).shortCount).toBe(1);
		const saved = await saveSession(db, {
			recipeId: recipe,
			from: { kind: 'scratch', batches: 1 },
			stopStageId: lastStage,
			count: 30,
			location: 'fridge',
			links: {},
			occurredAt: NOW,
			userId: null,
			orderId: o.id
		} as SaveInput);
		// 1 of 2 made used 500 g; the other batch needs 500 g of the 300 g left.
		const k = await kitchen();
		expect(k.recipes[0].makeHref).toBe(
			`/make/${recipe}/session?from=scratch&batches=1&order=${o.id}&back=${encodeURIComponent(`/orders/${o.id}`)}`
		);
		expect(k.ingredients).toEqual([
			{
				itemId: flour,
				itemName: 'Flour',
				amountText: '500 g',
				onHandText: '300 g',
				shortText: 'short 200 g'
			}
		]);
		expect(k.shortCount).toBe(1);
		// Back from Make: the order page shows what was stored, with Make's warnings, once.
		// A make session stores it through the backend: the value carries the path it is for.
		const jar = new Map([
			['make-warnings', encodeFlash(JSON.stringify(['Expected about 60 cookies']), '/orders')]
		]);
		const back = (await (orderLoad as unknown as Fn)({
			cookies: { get: (n: string) => jar.get(n), delete: (n: string) => void jar.delete(n) },
			params: { id: o.id },
			url: new URL(`http://localhost/orders/${o.id}?tab=kitchen&made=${saved.lotIds.join(',')}`)
		})) as { stored: unknown };
		expect(back.stored).toEqual({
			message: 'Stored 30 cookies Sugar cookies',
			warnings: ['Expected about 60 cookies']
		});
		expect(jar.has('make-warnings')).toBe(false);
		await cancelOrder(db, o.id, null, null, NOW);
		expect(await kitchen()).toMatchObject({ ingredients: [], shortCount: 0 });
	});

	it('sets aside part of a line, warns past the free stock, and refuses too many', async () => {
		await addStockByHand(db, {
			productId: cookie,
			qty: 2,
			unitCostCents: 100,
			frozen: false,
			occurredAt: NOW,
			userId: null
		});
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: cookie, qty: 4, discount: null }]
			},
			null,
			NOW
		);
		const lineId = (await getOrder(db, o.id, '2026-11-27'))!.lines[0].id;
		const data = async () =>
			(await (orderLoad as unknown as Fn)({
				cookies: noCookies,
				params: { id: o.id },
				url: new URL(`http://localhost/orders/${o.id}`)
			})) as { order: { lines: any[]; status: string }; kitchen: { allSetAside: boolean } };
		const aside = async (qty: string) => {
			const fd = new FormData();
			fd.set('lineId', lineId);
			fd.set('qty', qty);
			return await post(orderActions.setAside, fd, o.id);
		};
		expect((await data()).order.lines[0]).toMatchObject({
			qty: 4,
			setAsideQty: 0,
			stockText: 'In stock: 2',
			warnText: null,
			packUpTo: 0,
			packHref: null
		});
		expect(await aside('3')).toEqual({ success: true });
		const after = await data();
		expect(after.order.status).toBe('prepping');
		expect(after.order.lines[0]).toMatchObject({
			setAsideQty: 3,
			warnText: 'Only 2 free in stock'
		});
		expect(after.kitchen.allSetAside).toBe(false);
		const bad = await aside('5');
		expect(bad.status).toBe(400);
		expect(bad.data).toEqual({ message: 'Set aside 0 to 4' });
		expect(await aside('4')).toEqual({ success: true });
		expect(await data()).toMatchObject({
			order: { status: 'ready' },
			kitchen: { allSetAside: true }
		});
		// Picked up: the stock warning no longer applies.
		await pickUpOrder(db, o.id, null, NOW);
		expect((await data()).order.lines[0]).toMatchObject({ setAsideQty: 4, warnText: null });
	});

	it('suggests past customers as JSON', async () => {
		await findOrCreateCustomer(db, { name: 'Jane Doe', phone: '555-0142', email: 'j@x.com' }, NOW);
		const r = await (customersGet as unknown as Fn)({
			url: new URL('http://localhost/orders/customers?q=jan')
		});
		const body = await r.json();
		expect(body.customers).toEqual([
			{ name: 'Jane Doe', phone: '555-0142', email: 'j@x.com', notes: '', lastOrderText: '' }
		]);
	});
});

describe('balance words', () => {
	const money = (c: number) => formatMoney(c, 'USD', 'en-US');
	it('reads due, paid or overpaid', () => {
		expect(balanceText(500, money)).toBe('$5.00 due');
		expect(balanceText(0, money)).toBe('Paid');
		expect(balanceText(-1500, money)).toBe('Overpaid $15.00');
	});

	it('the order list and the order page read an overpaid balance the same', async () => {
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: cookie, qty: 1, discount: null }]
			},
			null,
			NOW
		);
		await recordPayment(db, {
			orderId: o.id,
			kind: 'payment',
			amountCents: 1800,
			paymentTypeId: (await listPaymentTypes(db))[0].id,
			userId: null,
			now: NOW
		});
		const list = (await (listLoad as unknown as Fn)({
			url: new URL('http://localhost/orders')
		})) as { orders: { balanceText: string }[] };
		expect(list.orders[0].balanceText).toBe('Overpaid $15.00');
		const one = (await (orderLoad as unknown as Fn)({
			cookies: noCookies,
			params: { id: o.id },
			url: new URL(`http://localhost/orders/${o.id}`)
		})) as { order: { balanceText: string } };
		expect(one.order.balanceText).toBe('Overpaid $15.00');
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

describe('order extras on the Kitchen tab', () => {
	const extraOrder = async () =>
		(
			await createOrder(
				db,
				{
					customer: { name: 'Quinn' },
					dueDate: '2026-12-13',
					fulfilment: 'pickup',
					discount: null,
					taxRateOverrideBps: null,
					lines: [{ kind: 'product', productId: cookie, qty: 1, discount: null }],
					status: 'confirmed'
				},
				null,
				NOW
			)
		).id;
	const napkinsItem = async () =>
		(
			await createItem(db, {
				name: 'Napkins',
				kind: 'supply',
				dimension: 'count',
				displayUnit: 'each'
			})
		).id;
	const form = (v: Record<string, string>) => {
		const fd = new FormData();
		for (const [k, val] of Object.entries(v)) fd.set(k, val);
		return fd;
	};
	const kitchen = async (id: string) =>
		(
			(await (orderLoad as unknown as Fn)({
				cookies: noCookies,
				params: { id },
				url: new URL(`http://localhost/orders/${id}?tab=kitchen`)
			})) as { kitchen: { extras: { name: string; amountText: string; id: string }[] } }
		).kitchen;

	it('addExtra adds a free extra and the page lists it', async () => {
		const o = await extraOrder();
		const napkins = await napkinsItem();
		const r = await post(
			orderActions.addExtra,
			form({ itemId: napkins, qty: '5', unit: 'each' }),
			o
		);
		expect(r).toMatchObject({ action: 'addExtra', ok: true });
		expect((await kitchen(o)).extras).toMatchObject([{ name: 'Napkins', amountText: '5 each' }]);
	});

	it('addExtra with errors keeps the values', async () => {
		const o = await extraOrder();
		const r = await post(orderActions.addExtra, form({ itemId: '', qty: '5', unit: 'each' }), o);
		expect(r.status).toBe(400);
		expect(r.data).toMatchObject({
			action: 'addExtra',
			fields: { item: 'Choose an item' },
			values: { qty: '5' }
		});
	});

	it('removeExtra drops it', async () => {
		const o = await extraOrder();
		const napkins = await napkinsItem();
		await post(orderActions.addExtra, form({ itemId: napkins, qty: '5', unit: 'each' }), o);
		const id = (await kitchen(o)).extras[0].id;
		await post(orderActions.removeExtra, form({ extraId: id }), o);
		expect((await kitchen(o)).extras).toEqual([]);
	});
});
