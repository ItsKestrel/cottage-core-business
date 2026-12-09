import { AREAS } from '../../src/lib/areas';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { lots, makeSessions, orders, settings } from '../../src/lib/core/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { archiveRecipe, getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { getLot } from '../../src/lib/core/kitchen/lots';
import { saveSession } from '../../src/lib/core/kitchen/make';
import { createOrder } from '../../src/lib/core/orders/orders';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as layoutLoad } from '../../src/routes/make/+layout.server';
import { load as pickerLoad } from '../../src/routes/make/+page.server';
import {
	load as startLoad,
	actions as startActions
} from '../../src/routes/make/[recipeId]/+page.server';
import {
	load as sessionLoad,
	actions as sessionActions
} from '../../src/routes/make/[recipeId]/session/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;
const MONEY = /cents|cost|price|margin/i;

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
let flour: string;
let butter: string;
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
	const mass = {
		kind: 'ingredient' as const,
		dimension: 'mass' as const,
		displayUnit: 'g' as const
	};
	flour = (await createItem(db, { name: 'Flour', ...mass })).id;
	butter = (await createItem(db, { name: 'Butter', ...mass })).id;
	for (const itemId of [flour, butter])
		await recordOpening(db, {
			itemId,
			qtyBase: 10000,
			unitCostCents: 3,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
});

/** Bulk dough (batches) -> Dough balls (48 per batch) -> Bake (Finished, cookies). */
async function cookies(name = 'Chocolate chip'): Promise<string> {
	return await saveRecipe(
		db,
		recipeDraft({
			name,
			yieldCount: '48',
			stages: [
				stageDraft({ key: 'bulk', name: 'Bulk dough', unit: 'batch' }),
				stageDraft({ key: 'balls', name: 'Dough balls', unit: 'count', countLabel: 'cookie' }),
				stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
			],
			lines: [
				ingDraft(flour, { amount: '500', stage: 'bulk' }),
				ingDraft(butter, { amount: '250', stage: 'balls' }),
				{
					key: 'x1',
					kind: 'extra',
					description: 'Oven gas',
					cost: '0.40',
					per: 'batch',
					stage: 'bake'
				}
			],
			steps: [
				{ key: 's1', stage: 'bulk', text: 'Cream the butter' },
				{ key: 's2', stage: 'balls', text: 'Scoop 2 tbsp balls' }
			]
		})
	);
}

const stageId = async (id: string, name: string) =>
	(await getRecipe(db, id))!.stages.find((s) => s.name === name)!.id;

/** One and a half batches of bulk dough, stored from scratch. */
async function bulkLot(id: string, batches = 1.5): Promise<string> {
	return (
		await saveSession(db, {
			recipeId: id,
			from: { kind: 'scratch', batches },
			stopStageId: await stageId(id, 'Bulk dough'),
			count: batches,
			location: 'fridge',
			links: {},
			occurredAt: Date.UTC(2026, 10, 22, 12),
			userId: null
		})
	).lotIds[0];
}

const start = (id: string, query = '', cookies = cookieJar()) =>
	(startLoad as unknown as Fn)({
		params: { recipeId: id },
		url: new URL(`http://localhost/make/${id}${query}`),
		cookies
	});

const session = (id: string, query: string, areas: string[] = ['kitchen', 'orders']) =>
	(sessionLoad as unknown as Fn)({
		params: { recipeId: id },
		url: new URL(`http://localhost/make/${id}/session${query}`),
		locals: { user: { id: 'u', areas } }
	});

async function status(fn: () => unknown): Promise<number | null> {
	try {
		await fn();
	} catch (e) {
		if (isHttpError(e)) return e.status;
		throw e;
	}
	return null;
}

describe('Make pages', () => {
	it('starting screen data has no money', async () => {
		const id = await cookies();
		const lotId = await bulkLot(id);
		const data = await start(id);
		expect(JSON.stringify(data)).not.toMatch(MONEY);
		expect(data.recipe).toEqual({
			id,
			name: 'Chocolate chip',
			metaText: '1 batch makes 48 cookies'
		});
		expect(data.sections.map((s: { stageName: string }) => s.stageName)).toEqual([
			'Bulk dough',
			'Dough balls'
		]);
		const [bulk] = data.sections;
		expect(bulk.lots).toEqual([
			{
				id: lotId,
				itemName: 'Chocolate chip - Bulk dough',
				location: 'fridge',
				remainingBase: 1.5,
				shown: { label: 'batch', factor: 1 },
				dateText: 'Made Sun Nov 22',
				dayText: 'Sun Nov 22',
				kit: false
			}
		]);
		expect(data.finished).toEqual({
			stageName: 'Bake',
			itemName: 'Chocolate chip',
			amountText: '0 cookies'
		});

		// The picker and the layout carry no money either.
		await archiveRecipe(db, await cookies('Old cookies'));
		const picker = await (pickerLoad as unknown as Fn)({});
		expect(JSON.stringify(picker)).not.toMatch(MONEY);
		expect(picker.recipes).toEqual([{ id, name: 'Chocolate chip' }]);
		const layout = await (layoutLoad as unknown as Fn)({ locals: {} });
		expect(layout).toMatchObject({ lockMinutes: 60, displayName: '', openOrders: 0 });
		expect(JSON.stringify(layout)).not.toMatch(MONEY);
		await db.update(settings).set({ bakingLockMinutes: 0 }).run();
		expect(await (layoutLoad as unknown as Fn)({ locals: {} })).toMatchObject({ lockMinutes: 0 });
		expect(await status(() => start('nope'))).toBe(404);
	});

	it('shows what was stored, once, with any warnings', async () => {
		const id = await cookies();
		const lotId = await bulkLot(id);
		const jar = cookieJar({ 'make-warnings': JSON.stringify(['Expected about 1.5']) });
		const data = await start(id, `?made=${lotId}`, jar);
		expect(data.stored).toEqual({
			message: 'Stored 1 1/2 batches Chocolate chip - Bulk dough',
			warnings: ['Expected about 1.5']
		});
		expect(jar.jar.has('make-warnings')).toBe(false);
		expect((await start(id)).stored).toBeNull();
	});

	it("session loader parses from= and lot= and rejects a lot of another recipe's stage with 400", async () => {
		const id = await cookies();
		const lotId = await bulkLot(id);
		const bulk = await stageId(id, 'Bulk dough');

		const scratch = await session(id, '?from=scratch&batches=1%201%2F2');
		expect(JSON.stringify(scratch)).not.toMatch(MONEY);
		expect(scratch.batches).toBe(1.5);
		expect(scratch.metaText).toBe('From scratch - 1 1/2 batches');
		expect(scratch.stages.map((s: { name: string; done: boolean }) => [s.name, s.done])).toEqual([
			['Bulk dough', false],
			['Dough balls', false],
			['Bake', false]
		]);
		expect(scratch.stages[0].lines).toEqual([
			expect.objectContaining({ itemName: 'Flour', qty: 750, unitLabel: 'g' })
		]);
		expect(scratch.stops.map((s: { label: string }) => s.label)).toEqual([
			'Stop here - store Chocolate chip - Bulk dough',
			'Stop here - store Chocolate chip - Dough balls',
			'Finish - store Chocolate chip'
		]);

		const fromLot = await session(id, `?from=${bulk}&lot=${lotId}:1`);
		expect(JSON.stringify(fromLot)).not.toMatch(MONEY);
		expect(fromLot.batches).toBe(1);
		expect(fromLot.metaText).toBe('Using 1 batch bulk dough (Sun Nov 22, fridge)');
		expect(fromLot.stages.map((s: { done: boolean }) => s.done)).toEqual([true, false, false]);
		expect(fromLot.used).toEqual([
			{ text: '1 of 1 1/2 batches bulk dough', stays: '1/2 batch stays in the fridge' }
		]);
		const balls = fromLot.stops[0];
		expect(balls).toMatchObject({
			outputName: 'Chocolate chip - Dough balls',
			expectedBase: 48,
			shown: { label: 'cookie', factor: 1 },
			unitChanges: true,
			kit: false,
			defaultLocation: 'fridge'
		});

		// Another recipe's stage, a lot that isn't a number, or nothing to start from: 400.
		const other = await cookies('Other cookies');
		const otherLot = await bulkLot(other);
		expect(
			await status(async () =>
				session(id, `?from=${await stageId(other, 'Bulk dough')}&lot=${otherLot}:1`)
			)
		).toBe(400);
		expect(await status(() => session(id, `?from=${bulk}&lot=${otherLot}:1`))).toBe(400);
		expect(await status(() => session(id, `?from=${bulk}&lot=${lotId}:abc`))).toBe(400);
		expect(await status(() => session(id, `?from=${bulk}&lot=${lotId}:2`))).toBe(400);
		expect(await status(() => session(id, '?from=scratch&batches=0'))).toBe(400);
		expect(await status(() => session(id, ''))).toBe(400);
		expect(await status(() => session('nope', '?from=scratch&batches=1'))).toBe(404);
	});

	it('save action stores a lot and redirects', async () => {
		const id = await cookies();
		const lotId = await bulkLot(id);
		const bulk = await stageId(id, 'Bulk dough');
		const fd = new FormData();
		fd.set('stop', await stageId(id, 'Dough balls'));
		fd.set('count', '30');
		fd.set('location', 'freezer');
		fd.set('links', '{}');
		const jar = cookieJar();
		const url = new URL(`http://localhost/make/${id}/session?from=${bulk}&lot=${lotId}:1`);
		let location = '';
		try {
			await (sessionActions.save as unknown as Fn)({
				params: { recipeId: id },
				url,
				request: new Request(url, { method: 'POST', body: fd }),
				locals: { user: { id: ownerId } },
				cookies: jar
			});
		} catch (e) {
			if (!isRedirect(e)) throw e;
			location = e.location;
		}
		const made = await db
			.select()
			.from(lots)
			.where(eq(lots.itemId, (await getLot(db, lotId))!.itemId))
			.all();
		expect(made).toHaveLength(1);
		const balls = (await db.select().from(lots).all()).find((l) => l.unitLabel === 'cookie')!;
		expect(balls).toMatchObject({ remainingBase: 30, location: 'freezer', createdBy: ownerId });
		expect(location).toBe(`/make/${id}?made=${balls.id}`);
		expect((await getLot(db, lotId))!.remainingBase).toBe(0.5);
		// 30 is far from the 48 expected: saved, with the warning for the next page.
		expect(JSON.parse(jar.jar.get('make-warnings')!)).toEqual(['Expected about 48 cookies']);

		// Unusable input is refused with a message, and nothing is saved.
		fd.set('count', 'lots');
		const refused = await (sessionActions.save as unknown as Fn)({
			params: { recipeId: id },
			url,
			request: new Request(url, { method: 'POST', body: fd }),
			locals: { user: { id: ownerId } },
			cookies: cookieJar()
		});
		expect(refused).toMatchObject({ status: 400, data: { message: 'Enter how many you made' } });
	});

	it('session loader warns of shortages and conversions for the stages left, with no money', async () => {
		const id = await cookies();
		// 30 batches need 15000 g of flour (10000 on hand) and 7500 g of butter (enough).
		const big = await session(id, '?from=scratch&batches=30');
		expect(big.warnings).toEqual(['Short on Flour: need 15000 g, have 10000 g']);
		expect(JSON.stringify(big.warnings)).not.toMatch(MONEY);
		expect((await session(id, '?from=scratch&batches=1')).warnings).toEqual([]);

		// From bulk dough on hand, the flour is already in it: only later stages count.
		const lotId = await bulkLot(id);
		const bulk = await stageId(id, 'Bulk dough');
		expect((await session(id, `?from=${bulk}&lot=${lotId}:1`)).warnings).toEqual([]);

		// A line whose unit can't convert says so.
		const odd = await saveRecipe(
			db,
			recipeDraft({
				name: 'Odd',
				stages: [stageDraft({ key: 'make', name: 'Make', unit: 'count', countLabel: 'bar' })],
				lines: [ingDraft(butter, { amount: '2', unit: 'cup', stage: 'make' })]
			})
		);
		const warnings = (await session(odd, '?from=scratch&batches=1')).warnings;
		expect(warnings).toEqual([expect.stringMatching(/^Butter: Add how much 1 cup weighs/)]);
	});

	it('save action warns when an ingredient goes below zero', async () => {
		const id = await cookies();
		const fd = new FormData();
		fd.set('stop', await stageId(id, 'Bulk dough'));
		fd.set('count', '30');
		fd.set('location', 'fridge');
		fd.set('links', '{}');
		const jar = cookieJar();
		const url = new URL(`http://localhost/make/${id}/session?from=scratch&batches=30`);
		try {
			await (sessionActions.save as unknown as Fn)({
				params: { recipeId: id },
				url,
				request: new Request(url, { method: 'POST', body: fd }),
				locals: { user: { id: ownerId } },
				cookies: jar
			});
		} catch (e) {
			if (!isRedirect(e)) throw e;
		}
		expect(JSON.parse(jar.jar.get('make-warnings')!)).toEqual(['Flour is below zero: -5000 g']);
	});

	it('save action backdates a session to noon of the day chosen', async () => {
		const id = await cookies();
		const query = '?from=scratch&batches=1';
		expect((await session(id, query)).today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const post = async (date: string) => {
			const fd = new FormData();
			fd.set('stop', await stageId(id, 'Bulk dough'));
			fd.set('count', '1');
			fd.set('location', 'fridge');
			fd.set('links', '{}');
			fd.set('date', date);
			const url = new URL(`http://localhost/make/${id}/session${query}`);
			try {
				return await (sessionActions.save as unknown as Fn)({
					params: { recipeId: id },
					url,
					request: new Request(url, { method: 'POST', body: fd }),
					locals: { user: { id: ownerId } },
					cookies: cookieJar()
				});
			} catch (e) {
				if (!isRedirect(e)) throw e;
				return null;
			}
		};
		expect(await post('2026-11-23')).toBeNull();
		const [lot] = await db.select().from(lots).all();
		expect(lot.occurredAt).toBe(Date.UTC(2026, 10, 23, 12));
		expect(await post('2999-01-01')).toMatchObject({
			status: 400,
			data: { message: "Date can't be in the future" }
		});
		expect(await db.select().from(lots).all()).toHaveLength(1);
	});

	it('an amount typed back as shown takes the exact amount, not the rounded one', async () => {
		// 1675 g of dough reads "1.68" kg; 7 bars a batch of 1.5 kg.
		const id = await saveRecipe(
			db,
			recipeDraft({
				name: 'Shortbread',
				yieldCount: '7',
				stages: [
					stageDraft({
						key: 'dough',
						name: 'Dough',
						unit: 'mass',
						amountPerBatch: '1.5',
						amountUnit: 'kg'
					}),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'bar' })
				],
				lines: [ingDraft(flour, { amount: '100', stage: 'dough' })]
			})
		);
		const dough = await stageId(id, 'Dough');
		const lotId = (
			await saveSession(db, {
				recipeId: id,
				from: { kind: 'scratch', batches: 1 },
				stopStageId: dough,
				count: 1675,
				location: 'fridge',
				links: {},
				occurredAt: Date.UTC(2026, 10, 22, 12),
				userId: null
			})
		).lotIds[0];
		const post = async (name: string, fields: Record<string, string>, query = '') => {
			const fd = new FormData();
			for (const [k, v] of Object.entries(fields)) fd.set(k, v);
			const path = name === 'save' ? `/make/${id}/session` : `/make/${id}`;
			const url = new URL(`http://localhost${path}${query}`);
			const actions = (name === 'save' ? sessionActions : startActions) as Record<string, Fn>;
			try {
				return await actions[name]({
					params: { recipeId: id },
					url,
					request: new Request(url, { method: 'POST', body: fd }),
					locals: { user: { id: ownerId } },
					cookies: cookieJar()
				});
			} catch (e) {
				if (!isRedirect(e)) throw e;
				return null;
			}
		};
		// Counting it back as shown is no change.
		await post('count', { lot: lotId, amount: '1.68' });
		expect((await getLot(db, lotId))!.remainingBase).toBe(1675);

		// Using "1.68" kg of it is all of it, and the stop's count typed back as shown is exact.
		const query = `?from=${dough}&lot=${lotId}:1680`;
		const plan = await session(id, query);
		const bakeId = await stageId(id, 'Bake');
		const bake = plan.stops.find((s: { stageId: string }) => s.stageId === bakeId);
		expect(bake.expectedBase).toBeCloseTo((1675 / 1500) * 7, 9);
		expect(
			await post(
				'save',
				{ stop: bake.stageId, count: '7.82', location: 'pantry', links: '{}' },
				query
			)
		).toBeNull();
		expect(await getLot(db, lotId)).toMatchObject({ remainingBase: 0, status: 'closed' });
		const bars = (await db.select().from(lots).all()).find((l) => l.unitLabel === 'bar')!;
		expect(bars.madeBase).toBe(bake.expectedBase);
	});

	it('lot actions move, count and toss from the starting screen', async () => {
		const id = await cookies();
		const lotId = await bulkLot(id);
		const post = async (name: string, fields: Record<string, string>) => {
			const fd = new FormData();
			for (const [k, v] of Object.entries(fields)) fd.set(k, v);
			const url = new URL(`http://localhost/make/${id}`);
			return await (startActions[name] as unknown as Fn)({
				params: { recipeId: id },
				url,
				request: new Request(url, { method: 'POST', body: fd }),
				locals: { user: { id: ownerId } }
			});
		};
		await post('move', { lot: lotId, to: 'freezer' });
		expect((await getLot(db, lotId))!.location).toBe('freezer');
		await post('count', { lot: lotId, amount: '1' });
		expect((await getLot(db, lotId))!.remainingBase).toBe(1);
		expect(await post('toss', { lot: lotId, reason: '' })).toMatchObject({
			status: 400,
			data: { message: 'Give a reason' }
		});
		await post('toss', { lot: lotId, reason: 'Freezer burn' });
		expect((await getLot(db, lotId))!.status).toBe('written_off');
	});

	it('a session for an order names it, for the owner only, and saves it on the session', async () => {
		const id = await cookies();
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Order' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [],
				status: 'confirmed'
			},
			null,
			Date.now()
		);
		const q = `?from=scratch&batches=1&order=${o.id}`;
		expect((await session(id, q)).order).toEqual({ id: o.id, title: `#${o.number} Jane Order` });
		// Without Orders there is no order; an unknown or closed order is ignored, with no banner.
		expect((await session(id, q, ['kitchen'])).order).toBeNull();
		expect((await session(id, '?from=scratch&batches=1&order=nope')).order).toBeNull();

		const url = new URL(`http://localhost/make/${id}/session${q}`);
		const fd = new FormData();
		fd.set('stop', await stageId(id, 'Bake'));
		fd.set('count', '48');
		fd.set('location', 'pantry');
		fd.set('links', '{}');
		const save = () =>
			(sessionActions.save as unknown as Fn)({
				params: { recipeId: id },
				url,
				request: new Request(url, { method: 'POST', body: fd }),
				locals: {
					user: {
						id: ownerId,
						areas: [...AREAS]
					}
				},
				cookies: cookieJar()
			});
		const thrown = await save().catch((e: unknown) => e);
		expect(isRedirect(thrown)).toBe(true);
		const saved = await db.select().from(makeSessions).all();
		expect(saved.map((x) => x.orderId)).toEqual([o.id]);
		// Saved for an order, it goes back to the order's Kitchen tab with what it stored.
		const made = await db.select().from(lots).where(eq(lots.sessionId, saved[0].id)).all();
		expect((thrown as { location: string }).location).toBe(
			`/orders/${o.id}?tab=kitchen&made=${made.map((l) => l.id).join(',')}`
		);
		expect((await db.select().from(orders).where(eq(orders.id, o.id)).get())!.status).toBe(
			'prepping'
		);

		await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, o.id)).run();
		expect((await session(id, q)).order).toBeNull();
	});
});
