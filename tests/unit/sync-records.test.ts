import type { ActionResult } from '$app/forms';
import { dispatchAction } from '../../src/lib/backend/dispatch';
import type { CoreDb } from '../../src/lib/core/db/types';
import { expenseCategories, orders, recipeCategories } from '../../src/lib/core/db/schema';
import type { Files } from '../../src/lib/core/files';
import { recordPayment } from '../../src/lib/core/orders/payments';
import { setAside } from '../../src/lib/core/orders/set-aside';
import { archiveRecipe } from '../../src/lib/core/recipes/recipes';
import { setSaleEvent } from '../../src/lib/core/selling/sales';
import { recordForm, sameForm } from '../../src/lib/sync/records';
import type { RecordForm, RecordRef } from '../../src/lib/sync/types';
import { eq } from 'drizzle-orm';
import { jpg, seedBusiness, type Business } from './helpers/business';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';

let db: CoreDb;
let files: Files;
let b: Business;
beforeEach(async () => {
	db = await openTestDb();
	files = memoryFiles();
	b = await seedBusiness(db, files);
});

/** Posts a form as the browser would. */
async function post(form: RecordForm, changes: Record<string, string> = {}) {
	const fd = new FormData();
	for (const [k, v] of form.fields) if (!(k in changes)) fd.append(k, v);
	for (const [k, v] of Object.entries(changes)) fd.append(k, v);
	if (form.photo) {
		const bytes = (await files.read(form.photo.area, form.photo.name))!;
		fd.set('photo', new File([bytes as BlobPart], form.photo.name));
	}
	return (await dispatchAction(
		new URL(form.url, 'http://localhost'),
		async () => fd,
		(routeId, params, target) => testEvent({ db, files, url: target.href, routeId, params })
	)) as ActionResult;
}
const get = async (kind: RecordRef['kind'], id: string) =>
	(await recordForm(db, files, { kind, id }))!;

const REFS: Record<RecordRef['kind'], (b: Business) => string | Promise<string>> = {
	recipe: (b) => b.cookies,
	'recipe-photo': (b) => b.cookies,
	order: (b) => b.order,
	'order-items': (b) => b.order,
	'order-status': (b) => b.order,
	'order-batches': (b) => `${b.order}/${b.cookies}`,
	'order-line': (b) => b.line,
	item: (b) => b.flour,
	'item-variant': (b) => b.yolk,
	product: (b) => b.cookieBox,
	'product-sale': (b) => b.cookieBox,
	event: (b) => b.market,
	'event-menu-line': (b) => `${b.market}/${b.cookieBox}`,
	'event-supply': async () =>
		(
			await import('../../src/lib/core/events/supplies').then((m) => m.listSupplies(db, b.market))
		)[0].id,
	'sale-event': (b) => b.sale,
	'expense-category': async () => (await db.select().from(expenseCategories).all())[0].id,
	'recipe-category': async () => (await db.select().from(recipeCategories).all())[0].id,
	'payment-type': () => 'pay-cash',
	discount: (b) => b.discount,
	settings: () => 'tax',
	archived: (b) => `recipes:${b.dough}`
};

describe("saving a record's own form changes nothing", () => {
	// An order's items are only ever compared.
	const saved = (Object.keys(REFS) as RecordRef['kind'][]).filter((k) => k !== 'order-items');
	it.each(saved)('%s', async (kind) => {
		if (kind === 'sale-event') await setSaleEvent(db, b.sale, b.market);
		if (kind === 'archived') await archiveRecipe(db, b.dough);
		const ref = { kind, id: await REFS[kind](b) };
		const before = await recordForm(db, files, ref);
		expect(before).not.toBeNull();
		const r = await post(before!);
		expect(['success', 'redirect']).toContain(r.type);
		const after = await recordForm(db, files, ref);
		expect(after).toEqual(before);
		expect(sameForm(before, after)).toBe(true);
	});

	it.each(['business', 'cost', 'locks', 'barcodes'])('the %s card', async (id) => {
		const before = await get('settings', id);
		expect((await post(before)).type).toBe('success');
		expect(await get('settings', id)).toEqual(before);
	});
});

it('a record that is not there has no form', async () => {
	const missing = '00000000-0000-4000-8000-000000000000';
	for (const kind of Object.keys(REFS) as RecordRef['kind'][]) {
		const id = kind === 'archived' ? `recipes:${missing}` : missing;
		expect([kind, await recordForm(db, files, { kind, id })]).toEqual([kind, null]);
	}
});

it("a payment, or the kitchen moving its status on, isn't an edit of the order", async () => {
	const before = await get('order', b.order);
	await recordPayment(db, {
		orderId: b.order,
		kind: 'deposit',
		amountCents: 500,
		paymentTypeId: 'pay-cash',
		paidOn: null,
		userId: 'quinn',
		now: Date.now()
	});
	await setAside(db, b.order, b.line, 1, Date.now());
	expect((await db.select().from(orders).where(eq(orders.id, b.order)).get())!.status).toBe(
		'prepping'
	);
	expect(sameForm(before, await get('order', b.order))).toBe(true);
});

it('a hand-set status is an edit; an automatic one reads as "auto"', async () => {
	expect((await get('order-status', b.order)).fields).toEqual([['status', 'confirmed']]);
	await setAside(db, b.order, b.line, 1, Date.now());
	expect((await get('order-status', b.order)).fields).toEqual([['status', 'auto']]);
});

it("an order's items change with what is on it, not with its note", async () => {
	const items = await get('order-items', b.order);
	const order = await get('order', b.order);
	await post(order, { dueNote: 'side door' });
	expect(sameForm(items, await get('order-items', b.order))).toBe(true);
	await post({
		...order,
		fields: order.fields.map(([k, v]) => [k, k === 'line.qty' && v === '2' ? '5' : v])
	});
	expect(sameForm(items, await get('order-items', b.order))).toBe(false);
});

it('a changed ingredient amount is a different recipe', async () => {
	const before = await get('recipe', b.dough);
	const draft = JSON.parse(before.fields[0][1]);
	draft.lines[0].amount = '600';
	await post(before, { recipeJson: JSON.stringify(draft) });
	expect(sameForm(before, await get('recipe', b.dough))).toBe(false);
});

it('a replaced photo with the same name is different', async () => {
	for (const [kind, id] of [
		['recipe-photo', b.cookies],
		['product', b.cookieBox]
	] as const) {
		const before = await get(kind, id);
		await files.write('photos', before.photo!.name, jpg(9));
		expect(sameForm(before, await get(kind, id))).toBe(false);
	}
});

it('fields in another order are the same form; a changed value or line order is not', () => {
	const form = (...fields: [string, string][]): RecordForm => ({ url: '/x', fields });
	const a = form(['name', 'A'], ['line.id', '1'], ['line.qty', '1'], ['line.qty', '2']);
	expect(sameForm(a, form(['line.qty', '1'], ['line.qty', '2'], ['name', 'A']))).toBe(true);
	expect(sameForm(a, form(['name', 'A'], ['line.qty', '2'], ['line.qty', '1']))).toBe(false);
	expect(sameForm(a, null)).toBe(false);
	expect(sameForm(null, null)).toBe(true);
});

it("a change to something else isn't an edit of what uses it", async () => {
	const refs: RecordRef[] = [
		{ kind: 'recipe', id: b.cookies },
		{ kind: 'order', id: b.order },
		{ kind: 'order-items', id: b.order },
		{ kind: 'product', id: b.cookieBox },
		{ kind: 'event', id: b.market },
		{ kind: 'event-menu-line', id: `${b.market}/${b.cookieBox}` }
	];
	const all = async () => await Promise.all(refs.map((r) => recordForm(db, files, r)));
	const before = await all();
	const { $client } = db as unknown as { $client: { exec(sql: string): void } };
	$client.exec(`update items set name = name || ' x', name_key = name_key || ' x' where kind != 'made';
		update customers set phone = '1', email = 'a@example.com', notes = 'n';
		update recipe_categories set name = 'Other';`);
	const after = await all();
	expect(refs.filter((_, i) => !sameForm(before[i], after[i]))).toEqual([]);
	$client.exec("update products set name = 'Other', price_cents = 1");
	const again = await all();
	expect(refs.filter((_, i) => !sameForm(before[i], again[i])).map((r) => r.kind)).toEqual([
		'product'
	]);
});
