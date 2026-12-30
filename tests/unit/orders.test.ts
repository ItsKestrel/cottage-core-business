import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { archiveProduct, createProduct, updateProduct } from '../../src/lib/core/products/products';
import { ValidationError } from '../../src/lib/core/errors';
import { orders } from '../../src/lib/core/db/schema';
import { eq } from 'drizzle-orm';
import { searchCustomers } from '../../src/lib/core/orders/customers';
import {
	createOrder,
	getOrder,
	listOrders,
	orderTitle,
	setStatusByHand,
	updateOrder,
	type OrderInput
} from '../../src/lib/core/orders/orders';
import { openTestDb } from './helpers/db';

const BASE = { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' };
const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let cookie: string;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { ...BASE, taxMode: 'added', taxRateBps: 700 });
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true })
	).id;
});

const input = (over: Partial<OrderInput> = {}): OrderInput => ({
	customer: { name: 'Jane Doe' },
	dueDate: '2026-12-01',
	fulfilment: 'pickup',
	discount: { kind: 'percent', bps: 1000 },
	taxRateOverrideBps: null,
	lines: [
		{ kind: 'product', productId: cookie, qty: 2, discount: null },
		{
			kind: 'custom',
			description: 'Name piping',
			qty: 1,
			priceCents: 500,
			recipeId: null,
			taxable: false,
			discount: null
		}
	],
	...over
});

describe('createOrder pricing', () => {
	it('prices lines, discount and tax, and numbers orders from 1', async () => {
		const o = await createOrder(db, input(), null, NOW);
		expect(o).toMatchObject({
			number: 1,
			status: 'new',
			subtotalCents: 1100,
			discountCents: 110,
			taxCents: 38,
			totalCents: 1028,
			taxMode: 'added',
			taxRateBps: 700,
			customerName: 'Jane Doe'
		});
		expect((await createOrder(db, input(), null, NOW)).number).toBe(2);
		expect(orderTitle(o)).toBe('#1 Jane Doe');
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		expect(d.lines.map((l) => l.description)).toEqual(['Cookie', 'Name piping']);
		expect(d.lines[0]).toMatchObject({ listPriceCents: 300, taxable: true, kind: 'product' });
	});

	it('starts confirmed when asked', async () => {
		expect((await createOrder(db, { ...input(), status: 'confirmed' }, null, NOW)).status).toBe(
			'confirmed'
		);
	});

	it('a tax override of 0 gives no tax, and later Settings changes leave the order alone', async () => {
		const o = await createOrder(db, input({ taxRateOverrideBps: 0 }), null, NOW);
		expect(o.taxCents).toBe(0);
		expect(o.taxRateOverrideBps).toBe(0);
		expect(o.totalCents).toBe(990);
		const p = await createOrder(db, input(), null, NOW);
		await updateSettings(db, { ...BASE, taxMode: 'added', taxRateBps: 900 });
		expect((await getOrder(db, p.id, '2026-11-27'))!).toMatchObject({
			taxRateBps: 700,
			taxCents: 38,
			totalCents: 1028
		});
	});

	it('keeps the list price when the product price changes later', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await updateProduct(db, cookie, {
			name: 'Cookie',
			priceCents: 400,
			taxable: true,
			forSale: true
		});
		expect((await getOrder(db, o.id, '2026-11-27'))!.lines[0].listPriceCents).toBe(300);
	});

	it('allows an order with no lines', async () => {
		const o = await createOrder(db, input({ lines: [] }), null, NOW);
		expect(o.totalCents).toBe(0);
	});

	it('validates the customer, date and lines', async () => {
		const fields = async (i: OrderInput) => {
			try {
				await createOrder(db, i, null, NOW);
			} catch (e) {
				return Object.keys((e as ValidationError).fields);
			}
			return [];
		};
		expect(await fields(input({ customer: { name: ' ' } }))).toContain('customer');
		expect(await fields(input({ dueDate: '2026-02-30' }))).toContain('dueDate');
		expect(
			await fields(
				input({ lines: [{ kind: 'product', productId: cookie, qty: 0, discount: null }] })
			)
		).toContain('lines');
		expect(
			await fields(
				input({
					lines: [
						{
							kind: 'custom',
							description: 'x',
							qty: 1,
							priceCents: -1,
							recipeId: null,
							taxable: false,
							discount: null
						}
					]
				})
			)
		).toContain('lines');
	});
});

describe('customers', () => {
	it('shares one customer between name spellings and finds it by search', async () => {
		const a = await createOrder(db, input({ customer: { name: 'jane doe' } }), null, NOW);
		const b = await createOrder(
			db,
			input({ customer: { name: 'Jane Doe', phone: '555-1234' } }),
			null,
			NOW + 1000
		);
		expect(a.customerId).toBe(b.customerId);
		const found = await searchCustomers(db, 'ja');
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({
			name: 'jane doe',
			phone: '555-1234',
			lastOrderAt: NOW + 1000
		});
		expect(await searchCustomers(db, 'doe')).toHaveLength(1);
		expect(await searchCustomers(db, 'zzz')).toHaveLength(0);
	});
});

describe('updateOrder', () => {
	it('reprices and keeps the number', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const u = await updateOrder(db, o.id, input({ discount: null }), NOW);
		expect(u).toMatchObject({ number: 1, discountCents: 0, subtotalCents: 1100 });
		expect((await getOrder(db, o.id, '2026-11-27'))!.lines).toHaveLength(2);
	});

	it('locks lines once picked up, but notes can still change', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, o.id)).run();
		let err: ValidationError | null = null;
		try {
			await updateOrder(db, o.id, input({ lines: [] }), NOW);
		} catch (e) {
			err = e as ValidationError;
		}
		expect(err?.fields.lines).toBe('Move it back from Picked up to change its items');
		const same = (await getOrder(db, o.id, '2026-11-27'))!;
		const u = await updateOrder(
			db,
			o.id,
			input({
				notes: 'Thanks',
				lines: [
					{ kind: 'product', productId: cookie, qty: 2, discount: null },
					{
						kind: 'custom',
						description: 'Name piping',
						qty: 1,
						priceCents: 500,
						recipeId: null,
						taxable: false,
						discount: null
					}
				]
			}),
			NOW
		);
		expect(u.notes).toBe('Thanks');
		expect(u.totalCents).toBe(same.totalCents);
	});

	it('asks to reopen a cancelled order', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, o.id)).run();
		await expect(updateOrder(db, o.id, input(), NOW)).rejects.toThrow(ValidationError);
		try {
			await updateOrder(db, o.id, input(), NOW);
		} catch (e) {
			expect((e as ValidationError).fields.lines).toBe('Reopen the order to change it');
		}
	});
});

describe('updateOrder keeps what each line was saved with', () => {
	const editInput = (
		d: NonNullable<Awaited<ReturnType<typeof getOrder>>>,
		extra: OrderInput['lines'] = []
	) =>
		input({
			lines: [
				{ kind: 'product', id: d.lines[0].id, productId: cookie, qty: 3, discount: null },
				...extra
			]
		});

	it('after a price change, rename and archive', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		await updateProduct(db, cookie, {
			name: 'Big Cookie',
			priceCents: 900,
			taxable: false,
			forSale: true
		});
		await archiveProduct(db, cookie);
		await updateOrder(db, o.id, editInput(d), NOW);
		const l = (await getOrder(db, o.id, '2026-11-27'))!.lines[0];
		expect(l).toMatchObject({
			description: 'Cookie',
			listPriceCents: 300,
			taxable: true,
			qty: 3
		});
	});

	it('a newly added line takes the current price', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		await updateProduct(db, cookie, {
			name: 'Cookie',
			priceCents: 400,
			taxable: true,
			forSale: true
		});
		const extra = { kind: 'product', productId: cookie, qty: 1, discount: null } as const;
		await updateOrder(db, o.id, editInput(d, [extra]), NOW);
		const lines = (await getOrder(db, o.id, '2026-11-27'))!.lines;
		expect(lines.map((l) => l.listPriceCents)).toEqual([300, 400]);
	});
});

describe('order lines saved again', () => {
	const lines = async (id: string) => (await getOrder(db, id, '2026-11-27'))!.lines;

	it('keep their ids, with their new values', async () => {
		const o = await createOrder(db, input(), null, NOW);
		const [a, b] = await lines(o.id);
		const asked = input().lines;
		await updateOrder(
			db,
			o.id,
			input({
				lines: [
					{ ...asked[1], id: b.id, qty: 4 },
					{ kind: 'product', productId: cookie, qty: 1, discount: null }
				]
			}),
			NOW
		);
		const after = await lines(o.id);
		expect(after[0]).toMatchObject({ id: b.id, qty: 4, position: 0 });
		expect(after[1].id).not.toBe(a.id);
		expect(after).toHaveLength(2);
	});

	it("another order's line, or the same line twice, gets an id of its own", async () => {
		const one = await createOrder(db, input(), null, NOW);
		const two = await createOrder(db, input(), null, NOW);
		const [theirs] = await lines(one.id);
		const [mine] = await lines(two.id);
		const line = input().lines[0];
		await updateOrder(
			db,
			two.id,
			input({
				lines: [
					{ ...line, id: theirs.id },
					{ ...line, id: mine.id },
					{ ...line, id: mine.id }
				]
			}),
			NOW
		);
		expect((await lines(one.id))[0].id).toBe(theirs.id);
		const ids = (await lines(two.id)).map((l) => l.id);
		expect(ids[1]).toBe(mine.id);
		expect(new Set([...ids, theirs.id]).size).toBe(4);
	});
});

describe('getOrder and listOrders', () => {
	it('computes balance and overdue', async () => {
		const o = await createOrder(db, input({ dueDate: '2026-11-20' }), null, NOW);
		const d = (await getOrder(db, o.id, '2026-11-27'))!;
		expect(d).toMatchObject({ paidCents: 0, balanceCents: 1028, overdue: true });
		expect((await getOrder(db, o.id, '2026-11-20'))!.overdue).toBe(false);
		expect(await getOrder(db, 'nope', '2026-11-27')).toBeNull();
	});

	it('lists open orders by due date and time, then the rest newest-due first', async () => {
		const a = await createOrder(db, input({ dueDate: '2026-12-05' }), null, NOW);
		const b = await createOrder(db, input({ dueDate: '2026-12-02', dueTime: '14:00' }), null, NOW);
		const c = await createOrder(db, input({ dueDate: '2026-12-02', dueTime: '09:00' }), null, NOW);
		const d = await createOrder(db, input({ dueDate: '2026-11-01' }), null, NOW);
		const e = await createOrder(db, input({ dueDate: '2026-11-10' }), null, NOW);
		await db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, d.id)).run();
		await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, e.id)).run();
		const open = await listOrders(db, { status: 'open', today: '2026-11-27' });
		expect(open.map((o) => o.id)).toEqual([c.id, b.id, a.id]);
		const all = await listOrders(db, { today: '2026-11-27' });
		expect(all.map((o) => o.id)).toEqual([c.id, b.id, a.id, e.id, d.id]);
		expect(all[0]).toMatchObject({ balanceCents: 1028, overdue: false });
	});
});

describe('setStatusByHand', () => {
	it('sets an open status and marks it as set by hand', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await db.update(orders).set({ statusAuto: true }).where(eq(orders.id, o.id)).run();
		const r = await setStatusByHand(db, o.id, 'ready');
		expect(r).toMatchObject({ status: 'ready', statusAuto: false });
	});

	it('leaves Picked up and Cancelled to their own actions', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await expect(setStatusByHand(db, o.id, 'picked_up' as never)).rejects.toThrow(ValidationError);
		await expect(setStatusByHand(db, o.id, 'cancelled' as never)).rejects.toThrow(ValidationError);
		await expect(setStatusByHand(db, 'nope', 'new')).rejects.toThrow(ValidationError);
	});

	it('moves a picked-up order back before setting the status', async () => {
		const o = await createOrder(db, input(), null, NOW);
		await db
			.update(orders)
			.set({ status: 'picked_up', pickedUpAt: NOW })
			.where(eq(orders.id, o.id))
			.run();
		expect(await setStatusByHand(db, o.id, 'new')).toMatchObject({
			status: 'new',
			pickedUpAt: null
		});
	});
});
