import type { CoreDb } from '../../src/lib/core/db/types';
import {
	customers,
	eventSupplies,
	items,
	itemVariants,
	lots,
	orderLines,
	orderPayments,
	orders,
	products,
	recipes,
	sales,
	syncDevices,
	syncIdMatches,
	syncReceipts
} from '../../src/lib/core/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import type { Files } from '../../src/lib/core/files';
import { getItem } from '../../src/lib/core/inventory/items';
import { addStartingLot, countLot } from '../../src/lib/core/kitchen/lots';
import { getRecipe, toDraft } from '../../src/lib/core/recipes/recipes';
import { newScope, runInScope } from '../../src/lib/core/action-scope';
import { UploadMissing } from '../../src/lib/sync/perform';
import { recordForm } from '../../src/lib/sync/records';
import { keepHistory, withHistory } from '../../src/lib/sync/history';
import type { Answer, DeviceAction, Fields, RecordRef } from '../../src/lib/sync/types';
import { DAY, jpg, seedBusiness, ymd, type Business } from './helpers/business';
import { clientOf, openTestDb } from './helpers/db';
import { QUINN, testEvent } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';
import { resolveAction } from '../../src/lib/backend/dispatch';
import { runAction } from '../../src/lib/backend/run';
import { actOn, performOn, sendAll, testDevice, type TestDevice } from './helpers/sync-device';

let db: CoreDb;
let files: Files;
let b: Business;
let d: TestDevice;
const HOUR = 3_600_000;
beforeEach(async () => {
	db = await openTestDb();
	files = memoryFiles();
	b = await seedBusiness(db, files);
	await db
		.insert(syncDevices)
		.values({ id: 'phone-1', userId: 'quinn', label: 'Device', tokenHash: 'x', createdAt: 1 })
		.run();
	d = await testDevice(db, files);
});

/** Sam, in the browser: through the endpoint's own wrapper, so edits keep their history. */
async function sam(url: string, fields: Fields, at = Date.now()) {
	const target = resolveAction(new URL(url, 'http://localhost'))!;
	const formData = new FormData();
	for (const [k, v] of fields) formData.append(k, v);
	const e = testEvent({
		db,
		files,
		url,
		params: target.params,
		routeId: target.routeId,
		user: { ...QUINN, id: 'sam' },
		formData
	});
	const r = await runInScope(newScope({ now: at }), () =>
		keepHistory(e, target.name, () => runAction({ [target.name]: target.action }, target.name, e))
	);
	if (r.type === 'failure' || r.type === 'error') throw new Error(JSON.stringify(r));
}
const dump = (o: CoreDb) => {
	const c = clientOf(o);
	const names = c
		.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")
		.pluck()
		.all() as string[];
	return names.map((n) => [n, c.prepare(`select * from "${n}"`).all()]);
};
const send = (a: DeviceAction, over = {}) => performOn(db, files, d, a, over);
const applied = (a: Answer) => {
	expect(a.outcome).toBe('applied');
	return a as Answer & { outcome: 'applied' };
};
const orderFields = (name: string, qty = '2'): Fields => [
	['customerName', name],
	['dueDate', ymd(Date.now() + 3 * DAY)],
	['fulfilment', 'pickup'],
	['status', 'confirmed'],
	['line.id', ''],
	['line.kind', 'product'],
	['line.productId', b.cookieBox],
	['line.description', 'Cookie box'],
	['line.qty', qty],
	['line.price', ''],
	['line.recipeId', ''],
	['line.roughCost', ''],
	['line.taxable', '1']
];
const formOf = async (ref: RecordRef, change: Record<string, string>, from: CoreDb = d.db) => {
	const form = (await recordForm(from, files, ref))!;
	return form.fields.map(([k, v]): [string, string] => [k, change[k] ?? v]);
};
const madeItem = (a: DeviceAction) =>
	Object.entries(a.made).find(([k]) => k.startsWith('item:'))![1][0];
const newItem = (name: string): Fields => [
	['name', name],
	['kind', 'ingredient'],
	['dimension', 'mass'],
	['displayUnit', 'g']
];

it('a new order, its edit and its deposit are one order with one payment', async () => {
	await d.act('/orders/new', orderFields('Alex'));
	const id = d.queue[0].made.order[0];
	await d.act(`/orders/${id}/edit`, await formOf({ kind: 'order', id }, { 'line.qty': '3' }));
	await d.act(`/orders/${id}?/pay`, [
		['kind', 'deposit'],
		['amount', '5'],
		['paymentTypeId', 'pay-cash']
	]);
	expect((await sendAll(db, files, d)).map((a) => a.outcome)).toEqual(Array(3).fill('applied'));
	const here = async (o: CoreDb) => ({
		orders: await o.select().from(orders).all(),
		lines: await o.select().from(orderLines).all(),
		payments: await o.select().from(orderPayments).all()
	});
	expect(await here(db)).toEqual(await here(d.db));
	expect((await here(db)).payments).toHaveLength(1);
	expect((await here(db)).lines.find((l) => l.orderId === id)!.qty).toBe(3);
});

it('the same action sent again gets the same answer and changes nothing', async () => {
	const a = await d.act(`/orders/${b.order}?/pay`, [
		['kind', 'payment'],
		['amount', '5'],
		['paymentTypeId', 'pay-cash']
	]);
	const first = await send(a);
	const before = dump(db);
	expect(await send(a)).toEqual(first);
	expect(dump(db)).toEqual(before);
});

it('a refusal sent again is refused again, and still holds back what needs it', async () => {
	await actOn(db, files, '/inventory/new', newItem('Cocoa'));
	const a = await d.act('/inventory/new', newItem('cocoa'));
	const first = await send(a);
	d.held.ids.length = 0;
	expect(await send(a)).toEqual(first);
	expect(d.held.ids).toContain(madeItem(a));
});

it('a pickup already marked is turned down', async () => {
	const a = await d.act(`/orders/${b.order}?/pickup`);
	await actOn(db, files, `/orders/${b.order}?/pickup`, []);
	const fresh = () => db.select({ n: products.freshQty }).from(products).get();
	const before = await fresh();
	expect(await send(a)).toMatchObject({
		outcome: 'turned-down',
		reason: 'refused',
		messages: ['Already picked up']
	});
	expect(await fresh()).toEqual(before);
});

it('a pickup of an order whose items changed is turned down, with theirs', async () => {
	const a = await d.act(`/orders/${b.order}?/pickup`);
	await sam(
		`/orders/${b.order}/edit`,
		await formOf({ kind: 'order', id: b.order }, { 'line.qty': '4' }, db)
	);
	const answer = await send(a);
	expect(answer).toMatchObject({
		outcome: 'turned-down',
		reason: 'record-changed',
		theirs: { byName: 'Sam', form: { url: `/orders/${b.order}/edit` } }
	});
	const { theirs } = answer as Answer & { outcome: 'turned-down' };
	expect(theirs!.form).toEqual(await recordForm(db, files, { kind: 'order', id: b.order }));
	expect((await db.select().from(orders).get())!.status).not.toBe('picked_up');
});

it('a pickup of an order whose notes changed goes through', async () => {
	const a = await d.act(`/orders/${b.order}?/pickup`);
	await sam(
		`/orders/${b.order}/edit`,
		await formOf({ kind: 'order', id: b.order }, { notes: 'Ring the bell' }, db)
	);
	applied(await send(a));
});

it("an existing customer is used, and later actions naming the device's id reach it", async () => {
	await sam('/orders/new', orderFields('Alex'));
	const a = await d.act('/orders/new', orderFields('alex'));
	const theirs = Object.entries(a.made).find(([k]) => k.startsWith('customer:'))![1][0];
	const orderId = a.made.order[0];
	await d.act(
		`/orders/${orderId}/edit`,
		await formOf({ kind: 'order', id: orderId }, { notes: 'x' })
	);
	await sendAll(db, files, d);
	const all = (await db.select().from(customers).all()).filter((c) => c.nameKey === 'alex');
	expect(all).toHaveLength(1);
	expect(all[0].id).not.toBe(theirs);
	expect(await db.select().from(syncIdMatches).all()).toEqual([
		{ deviceId: 'phone-1', fromId: theirs, toId: all[0].id }
	]);
	const saved = await db.select().from(orders).where(eq(orders.id, orderId)).get();
	expect(saved).toMatchObject({ customerId: all[0].id, notes: 'x' });
});

it('an item whose name is taken is turned down with its match, and what needs it is held', async () => {
	await actOn(db, files, '/inventory/new', newItem('Cocoa'));
	const cocoa = (await db.select().from(items).where(eq(items.nameKey, 'cocoa')).get())!;
	const made = madeItem(await d.act('/inventory/new', newItem('cocoa ')));
	await d.act(`/inventory/${made}?/opening`, [
		['qty', '100'],
		['unit', 'g'],
		['cost', '2']
	]);
	await d.act(`/orders/${b.order}?/pay`, [
		['kind', 'payment'],
		['amount', '5'],
		['paymentTypeId', 'pay-cash']
	]);
	const waiting = [...d.queue];
	const answers = await sendAll(db, files, d);
	expect(answers).toMatchObject([
		{
			outcome: 'turned-down',
			reason: 'name-taken',
			match: { table: 'items', id: cocoa.id, name: 'Cocoa' }
		},
		{ outcome: 'held' },
		{ outcome: 'applied' }
	]);
	expect((await db.select().from(syncReceipts).all()).map((r) => r.actionId).sort()).toEqual(
		[waiting[0].id, waiting[2].id].sort()
	);
	// "Same one": the held action goes on the record that's here.
	d.held.ids.length = 0;
	await db
		.insert(syncIdMatches)
		.values({ deviceId: 'phone-1', fromId: made, toId: cocoa.id })
		.run();
	d.held.ids.push(made);
	applied(await send(waiting[1]));
	expect((await getItem(db, cocoa.id))!.onHandBase).toBe(100);
});

it('what a held action made is held too', async () => {
	await actOn(db, files, '/inventory/new', newItem('Cocoa'));
	const item = madeItem(await d.act('/inventory/new', newItem('Cocoa')));
	await d.act(`/inventory/${item}?/addVariant`, [
		['name', 'Dark cocoa'],
		['unit', 'g'],
		['gives', '1']
	]);
	const variant = d.queue[1].made['item-variant'][0];
	await d.act(`/inventory/${item}?/archiveVariant`, [['variantId', variant]]);
	expect((await sendAll(db, files, d)).map((a) => a.outcome)).toEqual([
		'turned-down',
		'held',
		'held'
	]);
	expect(d.held.ids).toContain(variant);
});

describe('two edits of one product', () => {
	const ref = () => ({ kind: 'product', id: b.cookieBox }) as const;
	const edit = async (at: number, price: string) =>
		await d.act(`/products/${b.cookieBox}/edit?/save`, await formOf(ref(), { price }), { at });
	const price = async () =>
		(await db.select().from(products).where(eq(products.id, b.cookieBox)).get())!.priceCents;

	it("the device's is newer: it's saved and the other is kept", async () => {
		const now = Date.now();
		const a = await edit(now - HOUR, '7.00');
		const samAt = now - 2 * HOUR;
		await sam(
			`/products/${b.cookieBox}/edit?/save`,
			await formOf(ref(), { price: '8.00' }, db),
			samAt
		);
		const theirs = await recordForm(db, files, ref());
		expect(applied(await send(a)).replaced).toEqual({ form: theirs, at: samAt, byName: 'Sam' });
		expect(await price()).toBe(700);
	});

	it("the photo replaced is given where it's kept", async () => {
		const now = Date.now();
		const ref = { kind: 'recipe-photo', id: b.cookies } as const;
		const url = `/recipes/${b.cookies}?/photo`;
		const a = await d.act(url, [], { at: now - HOUR, sent: { photo: jpg(6) } });
		await runInScope(newScope({ now: now - 2 * HOUR }), () =>
			withHistory({ db, files, ref, userId: 'sam' }, () =>
				actOn(db, files, url, [], { sent: { photo: jpg(5) } })
			)
		);
		const { form } = applied(await send(a)).replaced!;
		expect(form!.photo!.area).toBe('replaced');
		expect(await files.read('replaced', form!.photo!.name)).toEqual(jpg(5));
		expect(await files.read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(6));
	});

	it("the other is newer: the device's isn't saved, and later edits of it join it", async () => {
		const now = Date.now();
		await edit(now - 2 * HOUR, '7.00');
		await edit(now - 90 * 60_000, '7.50');
		await d.act(`/products/${b.cookieBox}?/forSale`, [], { at: now });
		await sam(
			`/products/${b.cookieBox}/edit?/save`,
			await formOf(ref(), { price: '8.00' }, db),
			now - HOUR
		);
		const theirs = await recordForm(db, files, ref());
		const answers = await sendAll(db, files, d);
		expect(answers[0]).toMatchObject({
			outcome: 'newer-edit',
			theirs: { form: theirs, at: now - HOUR, byName: 'Sam' }
		});
		expect(answers.slice(1).map((a) => a.outcome)).toEqual(['held', 'held']);
		expect(await price()).toBe(800);
	});

	it("at a time that is not known, the server's stands", async () => {
		const a = await edit(Date.now(), '7.00');
		await actOn(
			db,
			files,
			`/products/${b.cookieBox}/edit?/save`,
			await formOf(ref(), { price: '8.00' }, db)
		);
		expect(await send(a)).toMatchObject({
			outcome: 'newer-edit',
			theirs: { at: null, byName: null }
		});
	});

	it('asking for the same thing is no difference', async () => {
		const a = await edit(Date.now() - HOUR, '7.00');
		await sam(`/products/${b.cookieBox}/edit?/save`, await formOf(ref(), { price: '7.00' }, db));
		expect(applied(await send(a)).replaced).toBeUndefined();
	});

	it('of a product archived since, the archive stands', async () => {
		const a = await edit(Date.now() + 1000, '7.00');
		await sam(`/products/${b.cookieBox}/edit?/archive`, [], Date.now() - HOUR);
		const answer = await send(a);
		expect(answer).toMatchObject({
			outcome: 'newer-edit',
			theirs: { byName: 'Sam', form: { archived: true } }
		});
		expect(await price()).toBe(600);
	});
});

it('an edit of something that is gone is turned down as gone', async () => {
	const supply = (await d.db.select().from(eventSupplies).get())!.id;
	const fields: Fields = [
		['supplyId', supply],
		['itemId', b.napkin],
		['containers', '3'],
		['qtyEach', '50'],
		['unit', 'each']
	];
	const a = await d.act(`/events/${b.market}?/editSupply`, fields);
	const removal = await d.act(`/events/${b.market}?/removeSupply`, [['supplyId', supply]]);
	await actOn(db, files, `/events/${b.market}?/removeSupply`, [['supplyId', supply]]);
	expect(await send(a)).toMatchObject({ outcome: 'turned-down', reason: 'gone' });
	d.held.records.length = 0;
	applied(await send(removal));
});

it('a session made from a recipe edit that lost is recorded from its copy', async () => {
	const now = Date.now();
	const draft = toDraft((await getRecipe(d.db, b.dough))!);
	const line = draft.lines[0] as (typeof draft.lines)[0] & { amount: string };
	draft.lines = [{ ...line, id: undefined, key: 'new-line', amount: '700' } as never];
	await d.act(`/recipes/${b.dough}/edit`, [['recipeJson', JSON.stringify(draft)]], {
		at: now - 2 * HOUR
	});
	const stage = (await getRecipe(d.db, b.dough))!.stages[0].id;
	await d.act(
		`/make/${b.dough}/session?/save&from=scratch&batches=1`,
		[
			['stop', stage],
			['count', '1'],
			['location', 'fridge']
		],
		{ at: now - HOUR }
	);
	const theirs = toDraft((await getRecipe(db, b.dough))!);
	theirs.notes = 'Rest it';
	await sam(`/recipes/${b.dough}/edit`, [['recipeJson', JSON.stringify(theirs)]], now);
	const before = (await getItem(db, b.flour))!.onHandBase;
	expect((await sendAll(db, files, d)).map((a) => a.outcome)).toEqual(['newer-edit', 'applied']);
	expect((await getItem(db, b.flour))!.onHandBase).toBeCloseTo(before - 700);
});

describe("amounts typed in an item's own unit", () => {
	const flour = async (o: CoreDb = db) =>
		(await o.select().from(items).where(eq(items.id, b.flour)).get())!;
	const inKg = async (o: CoreDb) =>
		await o.update(items).set({ displayUnit: 'kg' }).where(eq(items.id, b.flour)).run();
	const count = (qty: string) => d.act('/inventory/count?/save', [[`count:${b.flour}`, qty]]);

	it('a count is in the unit the device showed, though it was switched here', async () => {
		const a = await count('5000');
		await inKg(db);
		applied(await send(a));
		expect(await flour()).toMatchObject({ onHandBase: 5000, displayUnit: 'kg' });
	});

	it("a count is in the unit the device showed, though the switch isn't here", async () => {
		await inKg(d.db);
		const a = await count('9');
		applied(await send(a));
		expect(await flour()).toMatchObject({ onHandBase: 9000, displayUnit: 'g' });
	});

	it('so are a cost, and what a variant gives', async () => {
		const cost = await d.act(`/inventory/${b.flour}?/setCost`, [['cost', '0.50']]);
		const variant = await d.act(`/inventory/${b.flour}?/addVariant`, [
			['name', 'Sifted'],
			['unit', 'g'],
			['gives', '0.9']
		]);
		await inKg(db);
		applied(await send(cost));
		applied(await send(variant));
		expect((await flour()).avgCostCentsPerBase).toBeCloseTo(
			(await flour(d.db)).avgCostCentsPerBase
		);
		const yields = async (o: CoreDb) =>
			(await o.select().from(itemVariants).where(eq(itemVariants.name, 'Sifted')).get())!.yieldBase;
		expect(await yields(db)).toBeCloseTo((await yields(d.db))!);
	});

	it('one measured differently since is turned down', async () => {
		const a = await count('5000');
		await db
			.update(items)
			.set({ dimension: 'volume', displayUnit: 'ml' })
			.where(eq(items.id, b.flour))
			.run();
		expect(await send(a)).toMatchObject({ outcome: 'turned-down', reason: 'refused' });
		expect((await flour()).onHandBase).toBe(10_000);
	});
});

it('a batch counted before it was closed here takes the count', async () => {
	const lot = await runInScope(newScope({ now: Date.now() - 3 * HOUR }), () =>
		addStartingLot(db, {
			itemId: b.cookieItem,
			amountBase: 24,
			location: 'pantry',
			occurredAt: Date.now() - 3 * HOUR,
			costCents: 600,
			userId: 'quinn'
		})
	);
	const there = await testDevice(db, files);
	const a = await there.act(
		`/inventory/${b.cookieItem}?/countLot`,
		[
			['lotId', lot],
			['qty', '1']
		],
		{ at: Date.now() - 2 * HOUR }
	);
	await countLot(db, lot, { remainingBase: 0, occurredAt: Date.now() - HOUR, userId: 'sam' });
	applied(await send(a));
	expect((await db.select().from(lots).where(eq(lots.id, lot)).get())!).toMatchObject({
		remainingBase: 0,
		status: 'closed'
	});
});

describe("the device's clock", () => {
	const pay = (at: number) =>
		d.act(
			`/orders/${b.order}?/pay`,
			[
				['kind', 'payment'],
				['amount', '5'],
				['paymentTypeId', 'pay-cash']
			],
			{ at }
		);
	const paidAt = async () => (await db.select().from(orderPayments).get())!.createdAt;

	it('two days fast never dates anything in the future', async () => {
		const now = Date.now();
		await send(await pay(now + 2 * DAY), { now });
		expect(await paidAt()).toBe(now);
	});

	it('two hours slow keeps the true time', async () => {
		const now = Date.now();
		await send(await pay(now - 3 * HOUR), { now, clockOffset: 2 * HOUR });
		expect(await paidAt()).toBe(now - HOUR);
	});

	it('the times inside a sale move with it', async () => {
		const now = Date.now();
		const op = saleOp(now - 3 * HOUR);
		await send(await d.sell(op, now - 3 * HOUR), { now, clockOffset: 2 * HOUR });
		const s = await db.select().from(sales).where(eq(sales.id, op.id)).get();
		expect(s).toMatchObject({ occurredAt: now - HOUR, createdAt: now - HOUR });
	});
});

const saleOp = (occurredAt: number) => ({
	kind: 'sale' as const,
	id: crypto.randomUUID(),
	occurredAt,
	eventId: null,
	paymentTypeId: 'pay-cash',
	cashReceivedCents: null,
	saleDiscount: null,
	tax: { mode: 'added' as const, rateBps: 700 },
	lines: [
		{
			kind: 'product' as const,
			productId: b.cookieBox,
			qty: 1,
			listPriceCents: 600,
			taxable: true,
			discount: null
		}
	]
});

it('an undo of a sale made offline works however late it arrives', async () => {
	const then = Date.now() - 2 * DAY;
	const op = saleOp(then);
	await d.sell(op, then);
	await d.sell(
		{ kind: 'undo', id: crypto.randomUUID(), saleId: op.id, at: then + 1000 },
		then + 1000
	);
	expect((await sendAll(db, files, d)).map((a) => a.outcome)).toEqual(['applied', 'applied']);
	const sale = (o: CoreDb) => o.select().from(sales).where(eq(sales.id, op.id)).get();
	expect((await sale(db))!.voidedAt).toBe(then + 1000);
	expect(await sale(db)).toEqual(await sale(d.db));
});

it('a sale that is refused holds back its undo', async () => {
	const op = saleOp(Date.now());
	await d.sell(op);
	await d.sell({ kind: 'undo', id: crypto.randomUUID(), saleId: op.id, at: Date.now() });
	(d.queue[0] as { op: { paymentTypeId: string } }).op.paymentTypeId = 'nope';
	expect(await sendAll(db, files, d)).toMatchObject([
		{ outcome: 'turned-down', reason: 'refused' },
		{ outcome: 'held' }
	]);
});

describe('photos', () => {
	const photo = `/recipes/`;
	it('arrive with their action', async () => {
		await d.act(`${photo}${b.cookies}?/photo`, [], { sent: { photo: jpg(7) } });
		applied((await sendAll(db, files, d))[0]);
		expect(await files.read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(7));
	});

	it('that have not arrived stop it, with nothing recorded', async () => {
		const a = await d.act(`${photo}${b.cookies}?/photo`, [], { sent: { photo: jpg(7) } });
		d.uploads.clear();
		const before = dump(db);
		await expect(send(a)).rejects.toThrow(UploadMissing);
		expect(dump(db)).toEqual(before);
	});

	it('stay as they were when the action fails', async () => {
		const a = await d.act(`${photo}${b.cookies}?/photo`, [], { sent: { photo: jpg(7) } });
		clientOf(db).exec(
			"create trigger broken before update of photo on recipes begin select raise(abort, 'broken'); end"
		);
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await send(a)).toMatchObject({ reason: 'unexpected' });
		log.mockRestore();
		expect(await files.read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(1));
		expect(await files.list('replaced')).toEqual([]);
	});

	it('are put back when writing them fails halfway', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
		const a = await d.act(`${photo}${b.cookies}?/photo`, [], { sent: { photo: png } });
		const broken: Files = { ...files, remove: () => Promise.reject(new Error('disk')) };
		let undone = false;
		broken.write = async (area, name, bytes) => {
			await files.write(area, name, bytes);
			undone = true;
		};
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		await performOn(db, broken, d, a).catch(() => {});
		log.mockRestore();
		expect(undone).toBe(true);
		expect(await files.read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(1));
		expect((await db.select().from(recipes).where(eq(recipes.id, b.cookies)).get())!.photo).toBe(
			`recipe-${b.cookies}.jpg`
		);
	});
});

it("an unexpected error undoes everything and isn't tried again", async () => {
	const a = await d.act('/orders/new', orderFields('Alex'));
	const client = clientOf(db);
	client.exec(
		"create trigger broken before insert on order_lines begin select raise(abort, 'broken'); end"
	);
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	const answer = await send(a);
	expect(answer).toMatchObject({
		outcome: 'turned-down',
		reason: 'unexpected',
		messages: ['Something went wrong on the server']
	});
	expect(log).toHaveBeenCalled();
	log.mockRestore();
	expect(await db.select().from(orders).all()).toHaveLength(1);
	expect((await db.select().from(customers).all()).map((c) => c.name)).toEqual(['Robin']);
	client.exec('drop trigger broken');
	expect(await send(a)).toEqual(answer);
});

it("a full disk is not the action's fault: it is tried again", async () => {
	const a = await d.act(`${'/recipes/'}${b.cookies}?/photo`, [], { sent: { photo: jpg(7) } });
	const full: Files = {
		...files,
		write: () => Promise.reject(Object.assign(new Error('no space'), { code: 'ENOSPC' }))
	};
	await expect(performOn(db, full, d, a)).rejects.toThrow('no space');
	expect(await db.select().from(syncReceipts).all()).toEqual([]);
	applied(await send(a));
});

it("cameBack for supplies the server hadn't taken yet is applied", async () => {
	const at = Date.now() + DAY + HOUR;
	const supply = (await d.db.select().from(eventSupplies).get())!.id;
	await d.takeDue(ymd(at), at);
	await d.act(
		`/events/${b.market}?/cameBack`,
		[
			['supplyId', supply],
			['q0', '4'],
			['q1', '2']
		],
		{ at: at + HOUR }
	);
	const [, back] = d.queue;
	applied(await send(back, { now: at + 2 * HOUR }));
	expect((await getItem(db, b.napkin))!.onHandBase).toBe(
		(await getItem(d.db, b.napkin))!.onHandBase
	);
	applied(await send(d.queue[0], { now: at + 2 * HOUR }));
	expect((await getItem(db, b.napkin))!.onHandBase).toBe(475);
});

it("the day's supplies aren't taken early by a device whose clock is ahead", async () => {
	const now = Date.now();
	const a = await d.takeDue(ymd(now + DAY), now + DAY);
	applied(await send(a, { now }));
	const untaken = await db
		.select()
		.from(eventSupplies)
		.where(and(isNull(eventSupplies.takenAt)))
		.all();
	expect(untaken).toHaveLength(1);
});

it('work done when stock is short is recorded, and says so', async () => {
	const lot = await runInScope(newScope({ now: Date.now() - HOUR }), () =>
		addStartingLot(db, {
			itemId: b.cookieItem,
			amountBase: 6,
			location: 'pantry',
			occurredAt: Date.now() - HOUR,
			costCents: null,
			userId: null
		})
	);
	d = await testDevice(db, files);
	const at = Date.now() - 1000;
	const a = await d.act(
		`/package/${b.cookieBox}?/pack`,
		[
			['packs', '1'],
			[`take.${b.cookieItem}`, '6'],
			['location', 'fresh'],
			['order', b.order],
			['line', b.line]
		],
		{ at }
	);
	expect(a.at).toBe(at);
	await actOn(db, files, `/inventory/${b.cookieItem}?/toss`, [
		['lotId', lot],
		['qty', '6'],
		['reason', 'Broken']
	]);
	expect(applied((await sendAll(db, files, d))[0]).notices).toEqual([
		{ kind: 'short', name: 'Cookies', byText: '6 each' }
	]);
});

it("an address that isn't a page's action is turned down", async () => {
	const a = await d.act(`/orders/${b.order}?/status`, [['status', 'prepping']]);
	for (const url of ['https://example.com/orders?/pay', '/nowhere?/x', '/sell?/reveal', '//x/y'])
		expect(await send({ ...a, id: crypto.randomUUID(), url })).toMatchObject({
			outcome: 'turned-down',
			reason: 'refused'
		});
});
