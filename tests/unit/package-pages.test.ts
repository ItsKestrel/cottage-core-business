import { isHttpError, isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { orderLines, recipes } from '../../src/lib/core/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { stockByProduct } from '../../src/lib/core/products/stock';
import { listPacks } from '../../src/lib/core/products/packing';
import { packWord } from '../../src/lib/pack-words';
import { createOrder, getOrder, type OrderInput } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import {
	load as pageLoad,
	actions as pageActions
} from '../../src/routes/(app)/package/+page.server';
import {
	load as oldLoad,
	actions as packActions
} from '../../src/routes/(app)/package/[productId]/+page.server';
import { load as historyLoad } from '../../src/routes/(app)/sessions/+page.server';
import {
	load as packPageLoad,
	actions as packPageActions
} from '../../src/routes/(app)/sessions/pack/[id]/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;
const MONEY = /cents|cost|price|margin|\$/i;
const T0 = Date.UTC(2026, 10, 22, 12);

function cookieJar(init: Record<string, string> = {}) {
	const jar = new Map(Object.entries(init));
	return {
		jar,
		get: (k: string) => jar.get(k),
		set: (k: string, v: string) => void jar.set(k, v),
		delete: (k: string) => void jar.delete(k)
	};
}

let ownerId: string;
let cookie: string;
let dough: string;
let dozen: string;
let box: string;

const line = (kind: 'content' | 'packaging', itemId: string, amount: string, unit = 'each') => ({
	key: 'k' + Math.random(),
	kind,
	itemId,
	amount,
	unit
});

beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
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
		qtyBase: 10000,
		unitCostCents: 1,
		occurredAt: T0 - 1,
		userId: null
	});
	box = (
		await createItem(db, {
			name: 'Kraft box',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await recordOpening(db, {
		itemId: box,
		qtyBase: 10,
		unitCostCents: 50,
		occurredAt: T0 - 1,
		userId: null
	});
	const recipe = await saveRecipe(
		db,
		recipeDraft({
			name: 'Chocolate chip',
			yieldCount: '12',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
	const bake = (await getRecipe(db, recipe))!.stages.find((s) => s.name === 'Bake')!;
	cookie = bake.outputItem!.id;
	await saveSession(db, {
		recipeId: recipe,
		stopStageId: bake.id,
		from: { kind: 'scratch', batches: 1 },
		count: 12,
		location: 'pantry',
		links: {},
		occurredAt: T0,
		userId: null
	} as SaveInput);
	// A weighed dough, shown in kg.
	const shortbread = await saveRecipe(
		db,
		recipeDraft({
			name: 'Shortbread',
			yieldCount: '1',
			stages: [
				stageDraft({
					key: 'dough',
					name: 'Dough',
					unit: 'mass',
					amountPerBatch: '1.5',
					amountUnit: 'kg'
				})
			],
			lines: [ingDraft(flour, { amount: '600', stage: 'dough' })]
		})
	);
	const doughStage = (await getRecipe(db, shortbread))!.stages.find((s) => s.name === 'Dough')!;
	dough = doughStage.outputItem!.id;
	dozen = (
		await createProduct(db, {
			name: 'Half dozen',
			priceCents: 1200,
			taxable: false,
			forSale: true
		})
	).id;
	await saveProductLines(db, dozen, [line('content', cookie, '6'), line('packaging', box, '1')]);
});

/** The /package load for a query string. */
const view = (query = '', jar = cookieJar()) =>
	(pageLoad as unknown as Fn)({ url: new URL(`http://localhost/package${query}`), cookies: jar });

async function pack(productId: string, fields: Record<string, string>, jar = cookieJar()) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	const url = new URL(`http://localhost/package/${productId}?/pack`);
	try {
		const r = await (packActions.pack as unknown as Fn)({
			params: { productId },
			url,
			request: new Request(url, { method: 'POST', body: fd }),
			locals: { user: { id: ownerId } },
			cookies: jar
		});
		return { result: r, location: null as string | null };
	} catch (e) {
		if (!isRedirect(e)) throw e;
		return { result: null, location: e.location };
	}
}

describe('Package pages', () => {
	it('package data has no money', async () => {
		const list = await view();
		expect(JSON.stringify(list)).not.toMatch(MONEY);
		expect(list.goods).toEqual([
			{
				itemId: cookie,
				name: 'Chocolate chip',
				amountText: '12',
				detailText: 'Made Nov 22 · Pantry',
				productCount: 1,
				onHand: true
			}
		]);
		expect(list.picked).toEqual({
			itemId: cookie,
			name: 'Chocolate chip',
			amountText: '12',
			products: [{ productId: dozen, name: 'Half dozen', upTo: 2 }]
		});
		expect(list.packed).toBeNull();

		const data = (await view(`?item=${cookie}&product=${dozen}`)).form;
		expect(JSON.stringify(data)).not.toMatch(MONEY);
		expect((await view(`?product=${dozen}`)).product).toEqual({ id: dozen, name: 'Half dozen' });
		expect(data.upTo).toBe(2);
		expect(data.takes).toEqual([
			{
				itemId: cookie,
				itemName: 'Chocolate chip',
				perPackBase: 6,
				beforeBase: 12,
				unitLabel: 'cookie',
				shown: { label: 'cookie', factor: 1 }
			}
		]);
		expect(data.packaging).toEqual([{ itemName: 'Kraft box', qty: 1, unitLabel: 'each' }]);

		// A line that can't convert has no per-pack amount; a weighed item reads in its own unit.
		await saveProductLines(db, dozen, [
			line('content', cookie, '100', 'g'),
			line('content', dough, '1')
		]);
		const odd = (await view(`?product=${dozen}`)).form;
		expect(odd.takes.map((t: { perPackBase: number | null }) => t.perPackBase)).toEqual([
			null,
			null
		]);
		await saveProductLines(db, dozen, [line('content', dough, '0.5', 'kg')]);
		expect((await view(`?product=${dozen}`)).form.takes[0]).toMatchObject({
			perPackBase: 500,
			unitLabel: 'g'
		});
	});

	describe('which good and product are picked', () => {
		let tray: string;
		let mixed: string;
		beforeEach(async () => {
			// A product that uses only the dough (none made yet), and a variety box of both.
			tray = (
				await createProduct(db, {
					name: 'Dough tray',
					priceCents: 900,
					taxable: false,
					forSale: true
				})
			).id;
			await saveProductLines(db, tray, [line('content', dough, '500', 'g')]);
			mixed = (
				await createProduct(db, {
					name: 'Variety box',
					priceCents: 2000,
					taxable: false,
					forSale: true
				})
			).id;
			await saveProductLines(db, mixed, [
				line('content', cookie, '3'),
				line('content', dough, '100', 'g')
			]);
		});

		it('with no params the first good with a product is picked, with its first packable product', async () => {
			const v = await view();
			expect(v.picked.itemId).toBe(cookie);
			expect(v.product).toEqual({ id: dozen, name: 'Half dozen' });
			// Packable products first; the variety box needs dough, so it can't be packed yet.
			expect(v.picked.products.map((p: { productId: string }) => p.productId)).toEqual([
				dozen,
				mixed
			]);
			expect(JSON.stringify(v)).not.toMatch(MONEY);
		});

		it('item picks that good; product picks that product', async () => {
			expect((await view(`?item=${cookie}&product=${mixed}`)).product.id).toBe(mixed);
			// The product wins over an item it doesn't use.
			const v = await view(`?item=${cookie}&product=${tray}`);
			expect(v.picked.itemId).toBe(dough);
			expect(v.product.id).toBe(tray);
			expect(v.form.upTo).toBe(0);
		});

		it('a named product whose good is used up stays picked, and the good shows "none on hand"', async () => {
			const v = await view(`?product=${tray}`);
			expect(v.goods.find((g: { itemId: string }) => g.itemId === dough)).toMatchObject({
				amountText: 'none on hand',
				onHand: false,
				productCount: 2
			});
			expect(v.picked).toMatchObject({ itemId: dough, amountText: 'none on hand' });
			expect(v.product.id).toBe(tray);
			expect(v.form.takes[0].beforeBase).toBe(0);
			// Without the product, a used-up good is not listed at all.
			expect((await view()).goods.map((g: { itemId: string }) => g.itemId)).toEqual([cookie]);
		});

		it('a variety box is listed under each of its goods', async () => {
			const ids = async (item: string) =>
				(await view(`?item=${item}&product=${mixed}`)).picked.products.map(
					(p: { productId: string }) => p.productId
				);
			expect(await ids(cookie)).toContain(mixed);
			expect(await ids(dough)).toEqual([tray, mixed]);
			expect((await view(`?item=${dough}&product=${mixed}`)).form.takes).toHaveLength(2);
		});

		it('unknown item and product fall back to the first good', async () => {
			expect((await view('?item=nope&product=nope')).picked.itemId).toBe(cookie);
			expect((await view('?item=nope')).picked.itemId).toBe(cookie);
			expect((await view('?item=nope')).product.id).toBe(dozen);
		});

		it('an archived product named in the url is ignored', async () => {
			await archiveProduct(db, tray);
			const v = await view(`?product=${tray}`);
			expect(v.picked.itemId).toBe(cookie);
			expect(v.product.id).toBe(dozen);
			expect(v.goods.map((g: { itemId: string }) => g.itemId)).toEqual([cookie]);
		});
	});

	it('the old route redirects to /package with item, product, order and line', async () => {
		const go = async (productId: string, query = '') => {
			try {
				await (oldLoad as unknown as Fn)({
					params: { productId },
					url: new URL(`http://localhost/package/${productId}${query}`)
				});
			} catch (e) {
				if (isRedirect(e)) return { status: e.status, location: e.location };
				if (isHttpError(e)) return { status: e.status, location: null };
				throw e;
			}
			throw new Error('did not redirect');
		};
		expect(await go(dozen)).toEqual({
			status: 303,
			location: `/package?item=${cookie}&product=${dozen}`
		});
		expect(await go(dozen, '?order=o1&line=l1')).toEqual({
			status: 303,
			location: `/package?item=${cookie}&product=${dozen}&order=o1&line=l1`
		});
		expect((await go('nope')).status).toBe(404);
	});

	it('pack on /package records stock and redirects back to the same good and product', async () => {
		const fd = new FormData();
		for (const [k, v] of Object.entries({
			product: dozen,
			item: cookie,
			packs: '1',
			location: 'fresh',
			[`take.${cookie}`]: '6'
		}))
			fd.set(k, v);
		const url = new URL('http://localhost/package?/pack');
		const jar = cookieJar();
		let location = '';
		try {
			await (pageActions.pack as unknown as Fn)({
				url,
				request: new Request(url, { method: 'POST', body: fd }),
				locals: { user: { id: ownerId } },
				cookies: jar
			});
		} catch (e) {
			if (!isRedirect(e)) throw e;
			location = e.location;
		}
		expect(location).toBe(`/package?item=${cookie}&product=${dozen}`);
		expect((await stockByProduct(db)).get(dozen)).toMatchObject({ fresh: 1, frozen: 0 });
		expect((await view('', jar)).packed).toMatchObject({ message: 'Packed 1 Half dozen' });
	});

	it('pack action records stock and redirects', async () => {
		const jar = cookieJar();
		const { location } = await pack(
			dozen,
			{ packs: '2', location: 'frozen', [`take.${cookie}`]: '11' },
			jar
		);
		expect(location).toBe(`/package?item=${cookie}&product=${dozen}`);
		expect((await stockByProduct(db)).get(dozen)).toMatchObject({ fresh: 0, frozen: 2 });
		const [p] = await listPacks(db);
		expect(p).toMatchObject({ packs: 2, location: 'frozen' });
		expect(p.lines.find((l) => l.kind === 'content')!.qtyBase).toBe(11);
		// The toast and the mismatch warning go to the Package page, once.
		const list = await view(`?item=${cookie}&product=${dozen}`, jar);
		expect(list.packed).toEqual({
			message: 'Packed 2 Half dozen',
			warnings: ['11 items for 2 packs - expected 12']
		});
		expect(jar.jar.has('package-flash')).toBe(false);
		expect(list.picked.products).toEqual([{ productId: dozen, name: 'Half dozen', upTo: 0 }]);

		// Unusable input is refused with a message, and nothing is saved.
		const refused = await pack(dozen, { packs: '2', location: 'fresh', [`take.${cookie}`]: '5' });
		expect(refused.result).toMatchObject({
			status: 400,
			data: { message: 'Only 1 cookie Chocolate chip on hand', field: `take.${cookie}` }
		});
		const none = await pack(dozen, { packs: '0', location: 'fresh' });
		expect(none.result).toMatchObject({
			status: 400,
			data: { message: 'Packs must be a whole number of 1 or more' }
		});
		const bad = await pack(dozen, { packs: '1', location: 'fresh', [`take.${cookie}`]: 'lots' });
		expect(bad.result).toMatchObject({
			status: 400,
			data: { message: 'Enter how much Chocolate chip to take' }
		});
		expect(await listPacks(db)).toHaveLength(1);
	});

	it('a take typed back as shown is the exact amount', async () => {
		const shortbread = (await db
			.select()
			.from(recipes)
			.where(eq(recipes.name, 'Shortbread'))
			.get())!;
		await saveSession(db, {
			recipeId: shortbread.id,
			stopStageId: (await getRecipe(db, shortbread.id))!.stages[0].id,
			from: { kind: 'scratch', batches: 1 },
			count: 1675,
			location: 'fridge',
			links: {},
			occurredAt: T0,
			userId: null
		} as SaveInput);
		const tub = (
			await createProduct(db, {
				name: 'Dough tub',
				priceCents: 900,
				taxable: false,
				forSale: true
			})
		).id;
		// 416.7 g a tub reads "0.42" kg: typed back, no mismatch.
		await saveProductLines(db, tub, [line('content', dough, '416.7', 'g')]);
		const jar = cookieJar();
		await pack(tub, { packs: '1', location: 'fresh', [`take.${dough}`]: '0.42' }, jar);
		const [p] = await listPacks(db);
		expect(p.lines[0].qtyBase).toBeCloseTo(416.7, 9);
		expect((await view('', jar)).packed.warnings).toEqual([]);
		// What's left (1258.3 g, "1.26" kg) typed back is all of it, not more than is on hand.
		const all = await pack(tub, { packs: '3', location: 'fresh', [`take.${dough}`]: '1.26' });
		expect(all.location).toBe(`/package?item=${dough}&product=${tub}`);
		expect((await listPacks(db))[0].lines[0].qtyBase).toBeCloseTo(1258.3, 9);
	});

	it('pack action backdates a pack to noon of the day chosen', async () => {
		expect((await view(`?product=${dozen}`)).form.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const { location } = await pack(dozen, {
			packs: '1',
			location: 'fresh',
			[`take.${cookie}`]: '6',
			date: '2026-11-23'
		});
		expect(location).toBe(`/package?item=${cookie}&product=${dozen}`);
		const [p] = await listPacks(db);
		expect(p.occurredAt).toBe(Date.UTC(2026, 10, 23, 12));
		// The day before the cookies were made is refused.
		const early = await pack(dozen, {
			packs: '1',
			location: 'fresh',
			[`take.${cookie}`]: '6',
			date: '2026-11-21'
		});
		expect(early.result).toMatchObject({
			status: 400,
			data: { message: "Can't be before the day it was made" }
		});
		expect(await listPacks(db)).toHaveLength(1);
	});

	it('Make history lists packs with sessions, and the pack page voids one', async () => {
		await pack(dozen, { packs: '1', location: 'fresh', [`take.${cookie}`]: '6' });
		const [p] = await listPacks(db);
		const history = await (historyLoad as unknown as Fn)({});
		expect(history.entries.map((e: { type: string }) => e.type)).toEqual(['pack', 'session']);
		expect(history.entries[0]).toMatchObject({
			href: `/sessions/pack/${p.id}`,
			productName: 'Half dozen',
			packedText: 'Packed 1 - Fresh',
			costText: '$3.50',
			voided: false
		});

		const page = await (packPageLoad as unknown as Fn)({ params: { id: p.id } });
		expect(page.pack.lines.map((l: { text: string }) => l.text)).toEqual([
			'6 cookies Chocolate chip',
			'1 each Kraft box'
		]);
		const voidIt = async (reason: string) => {
			const fd = new FormData();
			fd.set('reason', reason);
			return await (packPageActions.void as unknown as Fn)({
				params: { id: p.id },
				request: new Request('http://localhost/x', { method: 'POST', body: fd })
			});
		};
		expect((await voidIt(' ')).data.fields.reason).toBe('Give a reason for voiding');
		expect((await voidIt('Wrong')).ok).toBe(true);
		expect((await stockByProduct(db)).get(dozen)).toMatchObject({ fresh: 0, frozen: 0 });
		expect((await (packPageLoad as unknown as Fn)({ params: { id: p.id } })).pack.voided).toBe(
			true
		);
	});
});

describe('packs and back params', () => {
	it('prefills packs from the url when not packing for an order', async () => {
		expect((await view(`?product=${dozen}&packs=18`)).form.packsDefault).toBe(18);
		expect((await view(`?product=${dozen}`)).form.packsDefault).toBeNull();
	});
	it.each(['0', '-3', '2.5', 'abc'])('ignores the bad packs param %s', async (p) => {
		expect((await view(`?product=${dozen}&packs=${p}`)).form.packsDefault).toBeNull();
	});
	it('names where it came from, and drops unsafe back', async () => {
		const back = encodeURIComponent('/events/nope?tab=plan');
		expect((await view(`?product=${dozen}&back=${back}`)).back).toEqual({
			href: '/events/nope?tab=plan',
			label: 'Make'
		});
		expect(
			(await view(`?product=${dozen}&back=${encodeURIComponent('//evil.com')}`)).back
		).toBeNull();
		expect((await view(`?product=${dozen}`)).back).toBeNull();
	});
	it('keeps back through a pack', async () => {
		const { location } = await pack(dozen, {
			packs: '1',
			location: 'fresh',
			item: cookie,
			[`take.${cookie}`]: '6',
			back: '/events/E?tab=plan'
		});
		expect(location).toContain('back=%2Fevents%2FE%3Ftab%3Dplan');
		const bad = await pack(dozen, {
			packs: '1',
			location: 'fresh',
			item: cookie,
			[`take.${cookie}`]: '6',
			back: '//evil.com'
		});
		expect(bad.location).not.toContain('back=');
	});
});

describe('packWord', () => {
	it('counts packs by the kind of pack a product name ends in', () => {
		expect(packWord('Assorted dozen', 2)).toBe('dozen');
		expect(packWord('Chocolate chip half-dozen', 6)).toBe('half-dozens');
		expect(packWord('Chocolate chip 2-pack', 1)).toBe('2-pack');
		expect(packWord('Shortbread box', 3)).toBe('boxes');
		expect(packWord('Chocolate chip cookie', 2)).toBe('packs');
		expect(packWord('Dozen', 1)).toBe('pack');
	});

	describe('for an order', () => {
		async function orderOf(qty: number) {
			const input: OrderInput = {
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: dozen, qty, discount: null }]
			};
			const made = await createOrder(db, { ...input, status: 'confirmed' }, null, T0);
			return (await getOrder(db, made.id, '2026-11-22'))!;
		}
		// 24 more cookies: 36 on hand, so up to 6 packs.
		async function moreCookies() {
			const recipeId = (await db
				.select()
				.from(recipes)
				.where(eq(recipes.name, 'Chocolate chip'))
				.get())!.id;
			await saveSession(db, {
				recipeId,
				stopStageId: (await getRecipe(db, recipeId))!.stages.find((s) => s.name === 'Bake')!.id,
				from: { kind: 'scratch', batches: 2 },
				count: 24,
				location: 'pantry',
				links: {},
				occurredAt: T0,
				userId: null
			} as SaveInput);
		}
		const forOrder = (o: { id: string; lines: { id: string }[] }) => ({
			order: o.id,
			line: o.lines[0].id
		});

		it('defaults the packs to what the line still needs', async () => {
			await moreCookies();
			const o = await orderOf(4);
			const load = async () =>
				(await view(`?product=${dozen}&order=${o.id}&line=${o.lines[0].id}`)).form;
			expect((await load()).forOrder).toEqual({
				orderId: o.id,
				lineId: o.lines[0].id,
				title: `#${o.number} Jane Doe`,
				packsDefault: 4
			});
			expect((await load()).upTo).toBe(6);
			await db
				.update(orderLines)
				.set({ setAsideQty: 1 })
				.where(eq(orderLines.id, o.lines[0].id))
				.run();
			expect((await load()).forOrder.packsDefault).toBe(3);
			// A line that isn't there, or isn't this product's, is no order.
			expect((await view(`?product=${dozen}&order=${o.id}&line=nope`)).form.forOrder).toBeNull();
			expect((await view(`?product=${dozen}`)).form.forOrder).toBeNull();
		});

		it("the order line's default wins over the packs param", async () => {
			await moreCookies();
			const o = await orderOf(4);
			const f = (await view(`?product=${dozen}&packs=9&order=${o.id}&line=${o.lines[0].id}`)).form;
			expect(f.packsDefault).toBe(4);
		});

		it('sets the packs aside on the line and returns to the order', async () => {
			await moreCookies();
			const o = await orderOf(4);
			await db
				.update(orderLines)
				.set({ setAsideQty: 1 })
				.where(eq(orderLines.id, o.lines[0].id))
				.run();
			const jar = cookieJar();
			const { location } = await pack(
				dozen,
				{ packs: '3', location: 'fresh', [`take.${cookie}`]: '18', ...forOrder(o) },
				jar
			);
			expect(location).toBe(`/orders/${o.id}`);
			expect((await getOrder(db, o.id, '2026-11-22'))!.lines[0].setAsideQty).toBe(4);
			expect(JSON.parse(jar.jar.get('order-flash')!).message).toBe(
				`Packed 3 · 3 set aside for #${o.number}`
			);
			expect(jar.jar.has('package-flash')).toBe(false);
			// More than the line takes: the pack is recorded, the hold stops at the line.
			const more = await pack(
				dozen,
				{ packs: '1', location: 'fresh', [`take.${cookie}`]: '6', ...forOrder(o) },
				jar
			);
			expect(more.location).toBe(`/orders/${o.id}`);
			expect(JSON.parse(jar.jar.get('order-flash')!).message).toBe(
				"Packed 1 · the order can't take more"
			);
			expect((await getOrder(db, o.id, '2026-11-22'))!.lines[0].setAsideQty).toBe(4);
		});

		it('pack on /package for an order line sets aside and redirects to the order', async () => {
			await moreCookies();
			const o = await orderOf(4);
			const fd = new FormData();
			for (const [k, v] of Object.entries({
				product: dozen,
				packs: '3',
				location: 'fresh',
				...forOrder(o)
			}))
				fd.set(k, v);
			const url = new URL('http://localhost/package?/pack');
			let location = '';
			try {
				await (pageActions.pack as unknown as Fn)({
					url,
					request: new Request(url, { method: 'POST', body: fd }),
					locals: { user: { id: ownerId } },
					cookies: cookieJar()
				});
			} catch (e) {
				if (!isRedirect(e)) throw e;
				location = e.location;
			}
			expect(location).toBe(`/orders/${o.id}`);
			expect((await getOrder(db, o.id, '2026-11-22'))!.lines[0].setAsideQty).toBe(3);
		});

		it('records the pack but leaves the hold when the order is picked up', async () => {
			const o = await orderOf(2);
			await pickUpOrder(db, o.id, null, T0);
			const jar = cookieJar();
			const { location } = await pack(
				dozen,
				{ packs: '1', location: 'fresh', [`take.${cookie}`]: '6', ...forOrder(o) },
				jar
			);
			expect(location).toBe(`/orders/${o.id}`);
			expect(await listPacks(db)).toHaveLength(1);
			expect((await getOrder(db, o.id, '2026-11-22'))!.lines[0].setAsideQty).toBe(0);
			expect(JSON.parse(jar.jar.get('order-flash')!).message).toBe(
				"Packed 1 · the order can't take more"
			);
		});
	});
});
