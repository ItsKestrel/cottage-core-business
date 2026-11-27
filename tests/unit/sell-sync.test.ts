import type Database from 'better-sqlite3';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner, getUser } from '../../src/lib/server/users';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { getSale } from '../../src/lib/server/selling/sales';
import { sales, writeOffs } from '../../src/lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { MAX_OPS, type SyncOp } from '../../src/lib/sync-ops';
import { UNDO_WINDOW_MS, applyOps } from '../../src/lib/server/selling/sync';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { POST } from '../../src/routes/sell/sync/+server';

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
			username: 'quinn',
			displayName: 'Quinn',
			password: 'password123',
			pin: '1234',
			businessName: 'Quinn Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	cookie = createProduct(db, { name: 'Cookie', priceCents: 250, taxable: true, forSale: true }).id;
	addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
	card = listPaymentTypes(db).find((p) => p.label === 'Card')!.id;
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

const saleCount = () => db.select().from(sales).all().length;

describe('applyOps', () => {
	it('the same sale posted twice is recorded once and takes stock once', () => {
		const op = saleOp('s1', 3);
		expect(applyOps(db, [op], ctx())).toEqual([{ id: 's1', status: 'ok' }]);
		expect(applyOps(db, [op], ctx())).toEqual([{ id: 's1', status: 'ok' }]);
		expect(saleCount()).toBe(1);
		expect(fresh(cookie)).toBe(7);
		const sale = getSale(db, 's1')!;
		// The device's price is what was charged.
		expect(sale.totalCents).toBe(900);
		expect(sale.createdBy).toBe(ownerId);
	});

	it('a batch of a sale then its undo voids it', () => {
		const results = applyOps(
			db,
			[saleOp('s1'), { kind: 'undo', id: 'u1', saleId: 's1' } satisfies SyncOp],
			ctx()
		);
		expect(results).toEqual([
			{ id: 's1', status: 'ok' },
			{ id: 'u1', status: 'ok' }
		]);
		const sale = getSale(db, 's1')!;
		expect(sale.voidedAt).not.toBeNull();
		expect(sale.voidReason).toBe('Undone');
		expect(fresh(cookie)).toBe(10);
	});

	it('undo again after it applied is ok', () => {
		const undo = { kind: 'undo', id: 'u1', saleId: 's1' } satisfies SyncOp;
		applyOps(db, [saleOp('s1'), undo], ctx());
		expect(applyOps(db, [undo], ctx())).toEqual([{ id: 'u1', status: 'ok' }]);
		expect(fresh(cookie)).toBe(10);
	});

	it('undo of a missing sale is rejected', () => {
		expect(applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 'nope' }], ctx())).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Sale not found' }
		]);
	});

	it('undo of a sale voided for another reason is rejected', () => {
		applyOps(db, [saleOp('s1')], ctx());
		db.update(sales).set({ voidedAt: Date.now(), voidReason: 'Wrong item' }).run();
		expect(applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 's1' }], ctx())).toEqual([
			{ id: 'u1', status: 'rejected', message: 'This sale is already voided' }
		]);
	});

	it('undo past 5 minutes is rejected', () => {
		applyOps(db, [saleOp('s1')], ctx());
		const later = Date.now() + UNDO_WINDOW_MS + 1000;
		expect(
			applyOps(db, [{ kind: 'undo', id: 'u1', saleId: 's1' }], { userId: ownerId, now: later })
		).toEqual([
			{ id: 'u1', status: 'rejected', message: 'Too late to undo here - void it from Sales' }
		]);
		expect(getSale(db, 's1')!.voidedAt).toBeNull();
	});

	it('a validation failure rejects only that op', () => {
		const results = applyOps(
			db,
			[saleOp('s1'), saleOp('s2', 1, { paymentTypeId: 'nope' }), saleOp('s3', 1)],
			ctx()
		);
		expect(results).toEqual([
			{ id: 's1', status: 'ok' },
			{ id: 's2', status: 'rejected', message: 'Choose how they paid' },
			{ id: 's3', status: 'ok' }
		]);
		expect(saleCount()).toBe(2);
		expect(fresh(cookie)).toBe(7);
	});

	it('a malformed op is rejected, not thrown', () => {
		expect(applyOps(db, [{ kind: 'sale', id: 5 }], ctx())).toEqual([
			{ id: '5', status: 'rejected', message: 'Something went wrong' }
		]);
		expect(applyOps(db, [null, 'x', { kind: 'nope', id: 'a' }], ctx())).toEqual([
			{ id: '', status: 'rejected', message: 'Something went wrong' },
			{ id: '', status: 'rejected', message: 'Something went wrong' },
			{ id: 'a', status: 'rejected', message: 'Something went wrong' }
		]);
		expect(saleCount()).toBe(0);
	});

	it('a thrown error marks that op and the rest retry', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			// Each op runs in its own top-level transaction: make the second one fail.
			let calls = 0;
			const flaky = new Proxy(db, {
				get(target, prop, receiver) {
					if (prop === 'transaction')
						return (...args: unknown[]) => {
							if (++calls === 2) throw new Error('disk I/O error');
							return (target.transaction as (...a: unknown[]) => unknown).apply(target, args);
						};
					return Reflect.get(target, prop, receiver);
				}
			});
			const results = applyOps(flaky, [saleOp('s1'), saleOp('s2'), saleOp('s3')], ctx());
			expect(results).toEqual([
				{ id: 's1', status: 'ok' },
				{ id: 's2', status: 'retry' },
				{ id: 's3', status: 'retry' }
			]);
			expect(getSale(db, 's2')).toBeNull();
			expect(getSale(db, 's3')).toBeNull();
			expect(calls).toBe(2);
			expect(error).toHaveBeenCalled();
		} finally {
			error.mockRestore();
		}
	});

	it('a giveaway posted twice is recorded once; undoGiveaway by giveaway id voids its write-offs', () => {
		const give = {
			kind: 'giveaway',
			id: 'g1',
			occurredAt: Date.now() - 1000,
			eventId: null,
			lines: [{ productId: cookie, qty: 2 }]
		} satisfies SyncOp;
		expect(applyOps(db, [give], ctx())).toEqual([{ id: 'g1', status: 'ok' }]);
		expect(applyOps(db, [give], ctx())).toEqual([{ id: 'g1', status: 'ok' }]);
		expect(db.select().from(writeOffs).all()).toHaveLength(1);
		expect(fresh(cookie)).toBe(8);

		const undo = { kind: 'undoGiveaway', id: 'ug1', giveawayId: 'g1' } satisfies SyncOp;
		expect(applyOps(db, [undo], ctx())).toEqual([{ id: 'ug1', status: 'ok' }]);
		const w = db.select().from(writeOffs).where(eq(writeOffs.id, 'g1:1')).get()!;
		expect(w.voidedAt).not.toBeNull();
		expect(w.voidReason).toBe('Undone');
		expect(fresh(cookie)).toBe(10);
		// Again, after it applied.
		expect(applyOps(db, [undo], ctx())).toEqual([{ id: 'ug1', status: 'ok' }]);
		// Unknown giveaway.
		expect(applyOps(db, [{ kind: 'undoGiveaway', id: 'ug2', giveawayId: 'nope' }], ctx())).toEqual([
			{ id: 'ug2', status: 'rejected', message: 'Giveaway not found' }
		]);
	});
});

describe('POST /sell/sync', () => {
	const locals = () => ({ user: getUser(db, ownerId), session: { id: 's', selling: true } });
	const post = (body: string, type = 'application/json') =>
		POST({
			request: new Request('http://localhost/sell/sync', {
				method: 'POST',
				headers: { 'content-type': type },
				body
			}),
			locals: locals()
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
		expect(saleCount()).toBe(0);
	});

	it('200 with results and no-store', async () => {
		const res = await post(
			JSON.stringify({ ops: [saleOp('s1')] }),
			'application/json; charset=utf-8'
		);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ results: [{ id: 's1', status: 'ok' }] });
		expect(getSale(db, 's1')!.createdBy).toBe(ownerId);
	});
});
