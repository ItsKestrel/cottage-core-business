import type Database from 'better-sqlite3';
import { createOwner } from '../../src/lib/server/users';
import { getUser } from '../../src/lib/core/users';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { getSale } from '../../src/lib/core/selling/sales';
import { sales, writeOffs } from '../../src/lib/core/db/schema';
import { eq, type SQL } from 'drizzle-orm';
import { MAX_OPS, parseOp, type SyncOp } from '../../src/lib/sync-ops';
import { createEvent, getEvent } from '../../src/lib/core/events/events';
import { events } from '../../src/lib/core/db/schema';
import { UNDO_WINDOW_MS, applyOps } from '../../src/lib/core/selling/sync';
import { setTill } from '../../src/lib/core/selling/till';
import { tills } from '../../src/lib/core/db/schema';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { POST } from '../../src/routes/sell/sync/+server';
import { openDb, type AppDb } from '../../src/lib/server/db';

let ownerId: string;
let cookie: string;
let card: string;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
const fresh = (id: string) =>
	(raw().prepare('select fresh_qty f from products where id = ?').get(id) as { f: number }).f;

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
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 250, taxable: true, forSale: true })
	).id;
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

const ctx = () => ({ userId: ownerId, now: Date.now() });

const saleOp = (id: string, qty = 2, over: Partial<Extract<SyncOp, { kind: 'sale' }>> = {}) =>
	({
		kind: 'sale',
		id,
		occurredAt: Date.now() - 1000,
		eventId: null,
		paymentTypeId: card,
		cashReceivedCents: null,
		saleDiscount: null,
		tax: { mode: 'off', rateBps: 0 },
		lines: [
			{
				kind: 'product',
				productId: cookie,
				qty,
				listPriceCents: 300,
				taxable: true,
				discount: null
			}
		],
		...over
	}) satisfies SyncOp;

const saleCount = async () => (await db.select().from(sales).all()).length;

describe('applyOps', () => {
	it('the same sale posted twice is recorded once and takes stock once', async () => {
		const op = saleOp('s1', 3);
		expect(await applyOps(db, [op], ctx())).toEqual([{ id: 's1', status: 'ok' }]);
		expect(await applyOps(db, [op], ctx())).toEqual([{ id: 's1', status: 'ok' }]);
		expect(await saleCount()).toBe(1);
		expect(fresh(cookie)).toBe(7);
		const sale = (await getSale(db, 's1'))!;
		// The device's price is what was charged.
		expect(sale.totalCents).toBe(900);
		expect(sale.createdBy).toBe(ownerId);
	});

	it('a batch of a sale then its undo voids it', async () => {
		const results = await applyOps(
			db,
			[saleOp('s1'), { kind: 'undo', id: 'u1', saleId: 's1' } satisfies SyncOp],
			ctx()
		);
		expect(results).toEqual([
			{ id: 's1', status: 'ok' },
			{ id: 'u1', status: 'ok' }
		]);
		const sale = (await getSale(db, 's1'))!;
		expect(sale.voidedAt).not.toBeNull();
		expect(sale.voidReason).toBe('Undone');
		expect(fresh(cookie)).toBe(10);
	});

	it('undo again after it applied is ok', async () => {
		const undo = { kind: 'undo', id: 'u1', saleId: 's1' } satisfies SyncOp;
		await applyOps(db, [saleOp('s1'), undo], ctx());
		expect(await applyOps(db, [undo], ctx())).toEqual([{ id: 'u1', status: 'ok' }]);
		expect(fresh(cookie)).toBe(10);
	});

	it('undo of a missing sale is rejected', async () => {
		expect(await applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 'nope' }], ctx())).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Sale not found' }
		]);
	});

	it('undo of a sale voided for another reason is rejected', async () => {
		await applyOps(db, [saleOp('s1')], ctx());
		await db.update(sales).set({ voidedAt: Date.now(), voidReason: 'Wrong item' }).run();
		expect(await applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 's1' }], ctx())).toEqual([
			{ id: 'u1', status: 'rejected', message: 'This sale is already voided' }
		]);
	});

	it('undo past 5 minutes is rejected', async () => {
		await applyOps(db, [saleOp('s1')], ctx());
		const later = Date.now() + UNDO_WINDOW_MS + 1000;
		expect(
			await applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 's1' }], {
				userId: ownerId,
				now: later
			})
		).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Too late to undo here - void it from Sales' }
		]);
		expect((await getSale(db, 's1'))!.voidedAt).toBeNull();
	});

	it('an undo tapped 30 s after the sale but applied 10 min later is ok', async () => {
		const t0 = Date.now();
		await applyOps(db, [saleOp('s1', 2, { occurredAt: t0 })], { userId: ownerId, now: t0 });
		const undo = { kind: 'undo', id: 'u1', saleId: 's1', at: t0 + 30_000 } satisfies SyncOp;
		expect(await applyOps(db, [undo], { userId: ownerId, now: t0 + 10 * 60_000 })).toEqual([
			{ id: 'u1', status: 'ok' }
		]);
		expect((await getSale(db, 's1'))!.voidReason).toBe('Undone');
	});

	it('an undo tapped 6 min after the sale is rejected', async () => {
		const t0 = Date.now();
		await applyOps(db, [saleOp('s1', 2, { occurredAt: t0 })], { userId: ownerId, now: t0 });
		const undo = { kind: 'undo', id: 'u1', saleId: 's1', at: t0 + 6 * 60_000 } satisfies SyncOp;
		expect(await applyOps(db, [undo], { userId: ownerId, now: t0 + 6 * 60_000 })).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Too late to undo here - void it from Sales' }
		]);
	});

	it('an undo whose tap time is in the future is clamped to now', async () => {
		const t0 = Date.now();
		await applyOps(db, [saleOp('s1', 2, { occurredAt: t0 })], { userId: ownerId, now: t0 });
		// Tapped "in an hour" by a wrong clock, applied 10 min after the sale: too late.
		const undo = { kind: 'undo', id: 'u1', saleId: 's1', at: t0 + 60 * 60_000 } satisfies SyncOp;
		expect(await applyOps(db, [undo], { userId: ownerId, now: t0 + 10 * 60_000 })).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Too late to undo here - void it from Sales' }
		]);
		// The same future tap applied promptly is ok.
		expect(await applyOps(db, [undo], { userId: ownerId, now: t0 + 60_000 })).toEqual([
			{ id: 'u1', status: 'ok' }
		]);
	});

	it('an undoGiveaway is timed from the tap too', async () => {
		const t0 = Date.now();
		const give = (id: string) =>
			({
				kind: 'giveaway',
				id,
				occurredAt: t0,
				eventId: null,
				lines: [{ productId: cookie, qty: 1 }]
			}) satisfies SyncOp;
		await applyOps(db, [give('g1'), give('g2')], { userId: ownerId, now: t0 });
		const late = { userId: ownerId, now: t0 + 10 * 60_000 };
		expect(
			await applyOps(
				db,
				[
					{ kind: 'undoGiveaway', id: 'ug1', giveawayId: 'g1', at: t0 + 30_000 },
					{ kind: 'undoGiveaway', id: 'ug2', giveawayId: 'g2', at: t0 + 6 * 60_000 }
				],
				late
			)
		).toEqual([
			{ id: 'ug1', status: 'ok' },
			{
				id: 'ug2',
				status: 'rejected',
				message: 'Too late to undo here - void it from the product page'
			}
		]);
	});

	it('a validation failure rejects only that op', async () => {
		const results = await applyOps(
			db,
			[saleOp('s1'), saleOp('s2', 1, { paymentTypeId: 'nope' }), saleOp('s3', 1)],
			ctx()
		);
		expect(results).toEqual([
			{ id: 's1', status: 'ok' },
			{ id: 's2', status: 'rejected', message: 'Choose how they paid' },
			{ id: 's3', status: 'ok' }
		]);
		expect(await saleCount()).toBe(2);
		expect(fresh(cookie)).toBe(7);
	});

	it('a malformed op is rejected, not thrown', async () => {
		expect(await applyOps(db, [{ kind: 'sale', id: 5 }], ctx())).toEqual([
			{ id: '5', status: 'rejected', message: 'Something went wrong' }
		]);
		expect(await applyOps(db, [null, 'x', { kind: 'nope', id: 'a' }], ctx())).toEqual([
			{ id: '', status: 'rejected', message: 'Something went wrong' },
			{ id: '', status: 'rejected', message: 'Something went wrong' },
			{ id: 'a', status: 'rejected', message: 'Something went wrong' }
		]);
		expect(await saleCount()).toBe(0);
	});

	it('a thrown error marks that op and the rest retry', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			// Each op runs in its own top-level transaction: make the second one fail to begin.
			let calls = 0;
			const flaky = new Proxy(db, {
				get(target, prop, receiver) {
					if (prop === 'run')
						return (query: SQL) => {
							const text = (query as unknown as { queryChunks: { value?: string[] }[] })
								.queryChunks[0]?.value?.[0];
							if (text === 'BEGIN IMMEDIATE' && ++calls === 2) throw new Error('disk I/O error');
							return target.run(query);
						};
					return Reflect.get(target, prop, receiver);
				}
			});
			const results = await applyOps(flaky, [saleOp('s1'), saleOp('s2'), saleOp('s3')], ctx());
			expect(results).toEqual([
				{ id: 's1', status: 'ok' },
				{ id: 's2', status: 'retry' },
				{ id: 's3', status: 'retry' }
			]);
			expect(await getSale(db, 's2')).toBeNull();
			expect(await getSale(db, 's3')).toBeNull();
			expect(calls).toBe(2);
			expect(error).toHaveBeenCalled();
		} finally {
			error.mockRestore();
		}
	});

	it('a giveaway posted twice is recorded once; undoGiveaway by giveaway id voids its write-offs', async () => {
		const give = {
			kind: 'giveaway',
			id: 'g1',
			occurredAt: Date.now() - 1000,
			eventId: null,
			lines: [{ productId: cookie, qty: 2 }]
		} satisfies SyncOp;
		expect(await applyOps(db, [give], ctx())).toEqual([{ id: 'g1', status: 'ok' }]);
		expect(await applyOps(db, [give], ctx())).toEqual([{ id: 'g1', status: 'ok' }]);
		expect(await db.select().from(writeOffs).all()).toHaveLength(1);
		expect(fresh(cookie)).toBe(8);

		const undo = { kind: 'undoGiveaway', id: 'ug1', giveawayId: 'g1' } satisfies SyncOp;
		expect(await applyOps(db, [undo], ctx())).toEqual([{ id: 'ug1', status: 'ok' }]);
		const w = (await db.select().from(writeOffs).where(eq(writeOffs.id, 'g1:1')).get())!;
		expect(w.voidedAt).not.toBeNull();
		expect(w.voidReason).toBe('Undone');
		expect(fresh(cookie)).toBe(10);
		// Again, after it applied.
		expect(await applyOps(db, [undo], ctx())).toEqual([{ id: 'ug1', status: 'ok' }]);
		// Unknown giveaway.
		expect(
			await applyOps(db, [{ kind: 'undoGiveaway', id: 'ug2', giveawayId: 'nope' }], ctx())
		).toEqual([{ id: 'ug2', status: 'rejected', message: 'Giveaway not found' }]);
	});
});

describe('event ops', () => {
	const eventOp = (over: Partial<Extract<SyncOp, { kind: 'event' }>> = {}) =>
		({
			kind: 'event',
			id: 'e1',
			name: 'Farmers market',
			date: '2026-11-27',
			createdAt: 1_000,
			...over
		}) satisfies SyncOp;

	it('parseOp accepts a well-formed event op and rejects a bad one', () => {
		expect(parseOp(eventOp())).toEqual(eventOp());
		const { name: _name, ...noName } = eventOp();
		expect(parseOp(noName)).toBeNull();
		expect(parseOp({ ...eventOp(), date: 20261127 })).toBeNull();
	});

	it('creates the event with that id, name and date', async () => {
		expect(await applyOps(db, [eventOp()], ctx())).toEqual([{ id: 'e1', status: 'ok' }]);
		const e = (await getEvent(db, 'e1'))!;
		expect(e).toMatchObject({ name: 'Farmers market', date: '2026-11-27', taxRateBps: null });
	});

	it('a createdAt in the future is stored as now at the latest', async () => {
		const now = Date.now();
		await applyOps(db, [eventOp({ createdAt: now + 86_400_000 })], { userId: ownerId, now });
		expect((await getEvent(db, 'e1'))!.createdAt).toBeLessThanOrEqual(now);
	});

	it('the same op again is ok and still makes one event', async () => {
		await applyOps(db, [eventOp()], ctx());
		expect(await applyOps(db, [eventOp()], ctx())).toEqual([{ id: 'e1', status: 'ok' }]);
		expect(await db.select().from(events).all()).toHaveLength(1);
	});

	it('a sale for the event in the same batch belongs to it', async () => {
		expect(await applyOps(db, [eventOp(), saleOp('s1', 1, { eventId: 'e1' })], ctx())).toEqual([
			{ id: 'e1', status: 'ok' },
			{ id: 's1', status: 'ok' }
		]);
		expect((await getSale(db, 's1'))!.eventId).toBe('e1');
	});

	it('a blank name is rejected', async () => {
		expect(await applyOps(db, [eventOp({ name: '  ' })], ctx())).toEqual([
			{ id: 'e1', status: 'rejected', message: 'Enter a name' }
		]);
		expect(await getEvent(db, 'e1')).toBeNull();
	});
});

describe('till ops', () => {
	const DAY = '2026-12-07';
	const tillOp = (id: string, over: Partial<Extract<SyncOp, { kind: 'till' }>> = {}) =>
		({
			kind: 'till',
			id,
			eventId: null,
			day: DAY,
			field: 'start',
			cents: 10000,
			at: Date.now() - 1000,
			...over
		}) satisfies SyncOp;
	const rows = async () => await db.select().from(tills).all();

	it('parseOp accepts a till op and refuses a bad field', () => {
		const op = tillOp('t1');
		expect(parseOp(op)).toEqual(op);
		expect(parseOp({ ...tillOp('t1'), field: 'other' })).toBeNull();
		expect(parseOp({ ...tillOp('t1'), cents: '5' })).toBeNull();
		expect(parseOp({ ...tillOp('t1'), day: 5 })).toBeNull();
	});

	it('a till op applies once', async () => {
		const op = tillOp('t1', { at: Date.now() - 60_000 });
		expect(await applyOps(db, [op], ctx())).toEqual([{ id: 't1', status: 'ok' }]);
		await setTill(db, {
			eventId: null,
			day: DAY,
			field: 'start',
			cents: 12000,
			at: Date.now() - 30_000,
			userId: ownerId
		});
		// A newer op id with an old time would be ignored too; this checks the same id is skipped.
		expect(await applyOps(db, [{ ...op, at: Date.now() }], ctx())).toEqual([
			{ id: 't1', status: 'ok' }
		]);
		expect(await rows()).toHaveLength(1);
		expect((await rows())[0].startCents).toBe(12000);
	});

	it('an older till op does not overwrite a newer value', async () => {
		await setTill(db, {
			eventId: null,
			day: DAY,
			field: 'counted',
			cents: 500,
			at: Date.now(),
			userId: null
		});
		const res = await applyOps(
			db,
			[tillOp('t2', { field: 'counted', cents: 900, at: Date.now() - 60_000 })],
			ctx()
		);
		expect(res).toEqual([{ id: 't2', status: 'ok' }]);
		expect((await rows())[0].countedCents).toBe(500);
	});

	it("two devices' starts for one event keep one till", async () => {
		const ev = (await createEvent(db, { name: 'Fair', date: DAY })).id;
		await applyOps(db, [tillOp('b', { eventId: ev, cents: 7000, at: 2000 })], ctx());
		await applyOps(db, [tillOp('a', { eventId: ev, cents: 5000, at: 1000 })], ctx());
		expect(await rows()).toHaveLength(1);
		expect((await rows())[0]).toMatchObject({
			key: `event:${ev}`,
			startCents: 7000,
			updatedBy: ownerId
		});
	});

	it('a device clock running ahead is capped at the server time', async () => {
		const now = Date.now();
		await applyOps(db, [tillOp('t3', { at: now + 3_600_000 })], { userId: ownerId, now });
		expect((await rows())[0].startSetAt).toBe(now);
	});

	it('a till op for an unknown event is rejected', async () => {
		expect(await applyOps(db, [tillOp('t4', { eventId: 'nope' })], ctx())).toEqual([
			{ id: 't4', status: 'rejected', message: 'Event not found' }
		]);
	});
});

describe('POST /sell/sync', () => {
	const locals = async () => ({
		user: await getUser(db, ownerId),
		session: { id: 's', selling: true }
	});
	const post = async (body: string, type = 'application/json') =>
		POST({
			request: new Request('http://localhost/sell/sync', {
				method: 'POST',
				headers: { 'content-type': type },
				body
			}),
			locals: await locals()
		} as never) as Promise<Response>;

	it('415 for a non-JSON body', async () => {
		const res = await post('ops=1', 'application/x-www-form-urlencoded');
		expect(res.status).toBe(415);
	});

	it('400 for more than 100 ops', async () => {
		const ops = Array.from({ length: MAX_OPS + 1 }, (_, i) => saleOp(`s${i}`, 1));
		expect(MAX_OPS).toBe(100);
		expect((await post(JSON.stringify({ ops }))).status).toBe(400);
		expect((await post(JSON.stringify({ ops: 'x' }))).status).toBe(400);
		expect((await post('not json')).status).toBe(400);
		expect(await saleCount()).toBe(0);
	});

	it('200 with results and no-store', async () => {
		const res = await post(
			JSON.stringify({ ops: [saleOp('s1')] }),
			'application/json; charset=utf-8'
		);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ results: [{ id: 's1', status: 'ok' }] });
		expect((await getSale(db, 's1'))!.createdBy).toBe(ownerId);
	});

	it('403 and nothing recorded for a user without Selling', async () => {
		const res = await POST({
			request: new Request('http://localhost/sell/sync', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ops: [saleOp('s1')] })
			}),
			locals: {
				user: { ...(await getUser(db, ownerId))!, areas: ['kitchen'] },
				session: { id: 's' }
			}
		} as never);
		expect(res.status).toBe(403);
		expect(await saleCount()).toBe(0);
	});
});
