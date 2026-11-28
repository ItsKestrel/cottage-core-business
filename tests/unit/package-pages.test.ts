import { isHttpError, isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { orderLines, recipes } from '../../src/lib/server/db/schema';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { stockByProduct } from '../../src/lib/server/products/stock';
import { listPacks } from '../../src/lib/server/products/packing';
import { packWord } from '../../src/lib/pack-words';
import { createOrder, getOrder, type OrderInput } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/package/+page.server';
import {
	load as packLoad,
	actions as packActions
} from '../../src/routes/(app)/package/[productId]/+page.server';
import { load as historyLoad } from '../../src/routes/(app)/sessions/+page.server';
import {
	load as packPageLoad,
	actions as packPageActions
} from '../../src/routes/(app)/sessions/pack/[id]/+page.server';

type Fn = (e: unknown) => any;
const MONEY = /cents|cost|price|margin/i;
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
			username: 'quinn',
			displayName: 'Quinn',
			password: 'password123',
			pin: '1234',
			businessName: 'Quinn Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	const flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flour,
		qtyBase: 10000,
		unitCostCents: 1,
		occurredAt: T0 - 1,
		userId: null
	});
	box = createItem(db, {
		name: 'Kraft box',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	recordOpening(db, {
		itemId: box,
		qtyBase: 10,
		unitCostCents: 50,
		occurredAt: T0 - 1,
		userId: null
	});
	const recipe = saveRecipe(
		db,
		recipeDraft({
			name: 'Chocolate chip',
			yieldCount: '12',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
	const bake = getRecipe(db, recipe)!.stages.find((s) => s.name === 'Bake')!;
	cookie = bake.outputItem!.id;
	saveSession(db, {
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
	const shortbread = saveRecipe(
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
	const doughStage = getRecipe(db, shortbread)!.stages.find((s) => s.name === 'Dough')!;
	dough = doughStage.outputItem!.id;
	dozen = createProduct(db, {
		name: 'Half dozen',
		priceCents: 1200,
		taxable: false,
		forSale: true
	}).id;
	saveProductLines(db, dozen, [line('content', cookie, '6'), line('packaging', box, '1')]);
});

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
	it('package data has no money', () => {
		const list = (listLoad as unknown as Fn)({ cookies: cookieJar() });
		expect(JSON.stringify(list)).not.toMatch(MONEY);
		expect(list.ready).toEqual([
			{
				itemId: cookie,
				itemName: 'Chocolate chip',
				amountText: '12',
				detailText: 'Made Nov 22 · Pantry'
			}
		]);
		expect(list.products).toEqual([{ productId: dozen, name: 'Half dozen', upTo: 2 }]);
		expect(list.packed).toBeNull();

		const data = (packLoad as unknown as Fn)({
			params: { productId: dozen },
			url: new URL('http://localhost/')
		});
		expect(JSON.stringify(data)).not.toMatch(MONEY);
		expect(data.product).toEqual({ id: dozen, name: 'Half dozen' });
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
		saveProductLines(db, dozen, [line('content', cookie, '100', 'g'), line('content', dough, '1')]);
		const odd = (packLoad as unknown as Fn)({
			params: { productId: dozen },
			url: new URL('http://localhost/')
		});
		expect(odd.takes.map((t: { perPackBase: number | null }) => t.perPackBase)).toEqual([
			null,
			null
		]);
		saveProductLines(db, dozen, [line('content', dough, '0.5', 'kg')]);
		const kg = (packLoad as unknown as Fn)({
			params: { productId: dozen },
			url: new URL('http://localhost/')
		});
		expect(kg.takes[0]).toMatchObject({ perPackBase: 500, unitLabel: 'g' });

		let status = 0;
		try {
			(packLoad as unknown as Fn)({
				params: { productId: 'nope' },
				url: new URL('http://localhost/')
			});
		} catch (e) {
			if (!isHttpError(e)) throw e;
			status = e.status;
		}
		expect(status).toBe(404);
	});

	it('pack action records stock and redirects', async () => {
		const jar = cookieJar();
		const { location } = await pack(
			dozen,
			{ packs: '2', location: 'frozen', [`take.${cookie}`]: '11' },
			jar
		);
		expect(location).toBe('/package');
		expect(stockByProduct(db).get(dozen)).toMatchObject({ fresh: 0, frozen: 2 });
		const [p] = listPacks(db);
		expect(p).toMatchObject({ packs: 2, location: 'frozen' });
		expect(p.lines.find((l) => l.kind === 'content')!.qtyBase).toBe(11);
		// The toast and the mismatch warning go to the Package page, once.
		const list = (listLoad as unknown as Fn)({ cookies: jar });
		expect(list.packed).toEqual({
			message: 'Packed 2 Half dozen',
			warnings: ['11 items for 2 packs - expected 12']
		});
		expect(jar.jar.has('package-flash')).toBe(false);
		expect(list.products).toEqual([{ productId: dozen, name: 'Half dozen', upTo: 0 }]);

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
		expect(listPacks(db)).toHaveLength(1);
	});

	it('a take typed back as shown is the exact amount', async () => {
		const shortbread = db.select().from(recipes).where(eq(recipes.name, 'Shortbread')).get()!;
		saveSession(db, {
			recipeId: shortbread.id,
			stopStageId: getRecipe(db, shortbread.id)!.stages[0].id,
			from: { kind: 'scratch', batches: 1 },
			count: 1675,
			location: 'fridge',
			links: {},
			occurredAt: T0,
			userId: null
		} as SaveInput);
		const tub = createProduct(db, {
			name: 'Dough tub',
			priceCents: 900,
			taxable: false,
			forSale: true
		}).id;
		// 416.7 g a tub reads "0.42" kg: typed back, no mismatch.
		saveProductLines(db, tub, [line('content', dough, '416.7', 'g')]);
		const jar = cookieJar();
		await pack(tub, { packs: '1', location: 'fresh', [`take.${dough}`]: '0.42' }, jar);
		const [p] = listPacks(db);
		expect(p.lines[0].qtyBase).toBeCloseTo(416.7, 9);
		expect((listLoad as unknown as Fn)({ cookies: jar }).packed.warnings).toEqual([]);
		// What's left (1258.3 g, "1.26" kg) typed back is all of it, not more than is on hand.
		const all = await pack(tub, { packs: '3', location: 'fresh', [`take.${dough}`]: '1.26' });
		expect(all.location).toBe('/package');
		expect(listPacks(db)[0].lines[0].qtyBase).toBeCloseTo(1258.3, 9);
	});

	it('pack action backdates a pack to noon of the day chosen', async () => {
		expect(
			(packLoad as unknown as Fn)({
				params: { productId: dozen },
				url: new URL('http://localhost/')
			}).today
		).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const { location } = await pack(dozen, {
			packs: '1',
			location: 'fresh',
			[`take.${cookie}`]: '6',
			date: '2026-11-23'
		});
		expect(location).toBe('/package');
		const [p] = listPacks(db);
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
		expect(listPacks(db)).toHaveLength(1);
	});

	it('Make history lists packs with sessions, and the pack page voids one', async () => {
		await pack(dozen, { packs: '1', location: 'fresh', [`take.${cookie}`]: '6' });
		const [p] = listPacks(db);
		const history = (historyLoad as unknown as Fn)({});
		expect(history.entries.map((e: { type: string }) => e.type)).toEqual(['pack', 'session']);
		expect(history.entries[0]).toMatchObject({
			href: `/sessions/pack/${p.id}`,
			productName: 'Half dozen',
			packedText: 'Packed 1 - Fresh',
			costText: '$3.50',
			voided: false
		});

		const page = (packPageLoad as unknown as Fn)({ params: { id: p.id } });
		expect(page.pack.lines.map((l: { text: string }) => l.text)).toEqual([
			'6 cookies Chocolate chip',
			'1 each Kraft box'
		]);
		const voidIt = (reason: string) => {
			const fd = new FormData();
			fd.set('reason', reason);
			return (packPageActions.void as unknown as Fn)({
				params: { id: p.id },
				request: new Request('http://localhost/x', { method: 'POST', body: fd })
			});
		};
		expect((await voidIt(' ')).data.fields.reason).toBe('Give a reason for voiding');
		expect((await voidIt('Wrong')).ok).toBe(true);
		expect(stockByProduct(db).get(dozen)).toMatchObject({ fresh: 0, frozen: 0 });
		expect((packPageLoad as unknown as Fn)({ params: { id: p.id } }).pack.voided).toBe(true);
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
		function orderOf(qty: number) {
			const input: OrderInput = {
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: dozen, qty, discount: null }]
			};
			const made = createOrder(db, { ...input, status: 'confirmed' }, null, T0);
			return getOrder(db, made.id, '2026-11-22')!;
		}
		// 24 more cookies: 36 on hand, so up to 6 packs.
		function moreCookies() {
			const recipeId = db.select().from(recipes).where(eq(recipes.name, 'Chocolate chip')).get()!
				.id;
			saveSession(db, {
				recipeId,
				stopStageId: getRecipe(db, recipeId)!.stages.find((s) => s.name === 'Bake')!.id,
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

		it('defaults the packs to what the line still needs', () => {
			moreCookies();
			const o = orderOf(4);
			const url = new URL(`http://localhost/package/${dozen}?order=${o.id}&line=${o.lines[0].id}`);
			const load = () => (packLoad as unknown as Fn)({ params: { productId: dozen }, url });
			expect(load().forOrder).toEqual({
				orderId: o.id,
				lineId: o.lines[0].id,
				title: `#${o.number} Jane Doe`,
				packsDefault: 4
			});
			expect(load().upTo).toBe(6);
			db.update(orderLines).set({ setAsideQty: 1 }).where(eq(orderLines.id, o.lines[0].id)).run();
			expect(load().forOrder.packsDefault).toBe(3);
			// A line that isn't there, or isn't this product's, is no order.
			const bad = new URL(`http://localhost/package/${dozen}?order=${o.id}&line=nope`);
			expect(
				(packLoad as unknown as Fn)({ params: { productId: dozen }, url: bad }).forOrder
			).toBeNull();
			const plain = new URL(`http://localhost/package/${dozen}`);
			expect(
				(packLoad as unknown as Fn)({ params: { productId: dozen }, url: plain }).forOrder
			).toBeNull();
		});

		it('sets the packs aside on the line and returns to the order', async () => {
			moreCookies();
			const o = orderOf(4);
			db.update(orderLines).set({ setAsideQty: 1 }).where(eq(orderLines.id, o.lines[0].id)).run();
			const jar = cookieJar();
			const { location } = await pack(
				dozen,
				{ packs: '3', location: 'fresh', [`take.${cookie}`]: '18', ...forOrder(o) },
				jar
			);
			expect(location).toBe(`/orders/${o.id}`);
			expect(getOrder(db, o.id, '2026-11-22')!.lines[0].setAsideQty).toBe(4);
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
			expect(getOrder(db, o.id, '2026-11-22')!.lines[0].setAsideQty).toBe(4);
		});

		it('records the pack but leaves the hold when the order is picked up', async () => {
			const o = orderOf(2);
			pickUpOrder(db, o.id, null, T0);
			const jar = cookieJar();
			const { location } = await pack(
				dozen,
				{ packs: '1', location: 'fresh', [`take.${cookie}`]: '6', ...forOrder(o) },
				jar
			);
			expect(location).toBe(`/orders/${o.id}`);
			expect(listPacks(db)).toHaveLength(1);
			expect(getOrder(db, o.id, '2026-11-22')!.lines[0].setAsideQty).toBe(0);
			expect(JSON.parse(jar.jar.get('order-flash')!).message).toBe(
				"Packed 1 · the order can't take more"
			);
		});
	});
});
