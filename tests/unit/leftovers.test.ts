import type Database from 'better-sqlite3';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createEvent } from '../../src/lib/core/events/events';
import { recordGiveaway } from '../../src/lib/core/selling/sales';
import { recordLeftovers, voidWriteOff } from '../../src/lib/core/selling/leftovers';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 15);
let db: CoreDb;
let a: string;
let b: string;
let c: string;
let ev: string;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
const stock = (id: string) =>
	raw().prepare('select fresh_qty f, frozen_qty z from products where id = ?').get(id) as {
		f: number;
		z: number;
	};
const offs = () =>
	raw().prepare('select * from write_offs order by kind').all() as Record<string, unknown>[];

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	const mk = async (name: string, priceCents: number) =>
		(await createProduct(db, { name, priceCents, taxable: false, forSale: true })).id;
	a = await mk('Cookie', 300);
	b = await mk('Brownie', 400);
	c = await mk('Scone', 500);
	for (const id of [a, b, c])
		await addStockByHand(db, {
			productId: id,
			qty: 10,
			unitCostCents: 100,
			frozen: false,
			occurredAt: NOW - 60_000,
			userId: null
		});
	ev = (await createEvent(db, { name: 'Market', date: '2026-11-27' } as never)).id;
});

describe('recordLeftovers', () => {
	it('the same leftovers id saved twice freezes once', async () => {
		const input = {
			id: 'save-1',
			eventId: null,
			occurredAt: NOW,
			userId: null,
			entries: [{ productId: a, qty: 2, outcome: 'frozen' as const }]
		};
		const first = await recordLeftovers(db, input);
		const again = await recordLeftovers(db, input);
		expect(again).toEqual(first);
		expect(first).toEqual({ frozen: 2, givenAway: 0, tossed: 0 });
		expect(stock(a)).toEqual({ f: 8, z: 2 });
	});

	it('a blank leftovers id is refused', async () => {
		for (const id of ['', '   ']) {
			await expect(
				recordLeftovers(db, { id, eventId: null, occurredAt: NOW, userId: null, entries: [] })
			).rejects.toThrow(expect.objectContaining({ fields: { leftovers: expect.any(String) } }));
		}
	});

	it('freezes, gives away and tosses in one save', async () => {
		const r = await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: ev,
			occurredAt: NOW,
			userId: null,
			entries: [
				{ productId: a, qty: 2, outcome: 'frozen' },
				{ productId: b, qty: 3, outcome: 'given_away' },
				{ productId: c, qty: 4, outcome: 'tossed', reason: 'spoiled' }
			]
		});
		expect(r).toEqual({ frozen: 2, givenAway: 3, tossed: 4 });
		expect(stock(a)).toEqual({ f: 8, z: 2 });
		expect(stock(b)).toEqual({ f: 7, z: 0 });
		expect(stock(c)).toEqual({ f: 6, z: 0 });
	});

	it('freezing more than the fresh stock flags Needs a count', async () => {
		const flag = () =>
			(raw().prepare('select needs_count_at n from products where id = ?').get(a) as { n: unknown })
				.n;
		await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: NOW,
			userId: null,
			entries: [{ productId: a, qty: 10, outcome: 'frozen' }]
		});
		expect(flag()).toBeNull();
		await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: NOW + 1,
			userId: null,
			entries: [{ productId: a, qty: 2, outcome: 'frozen' }]
		});
		expect(stock(a)).toEqual({ f: -2, z: 12 });
		expect(flag()).toBe(NOW + 1);
	});

	it('stock writes nothing', async () => {
		const r = await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: NOW,
			userId: null,
			entries: [{ productId: a, qty: 5, outcome: 'stock' }]
		});
		expect(r).toEqual({ frozen: 0, givenAway: 0, tossed: 0 });
		expect(stock(a)).toEqual({ f: 10, z: 0 });
		expect(offs()).toHaveLength(0);
	});

	it('tossed needs a reason', async () => {
		const run = (reason?: string) => () =>
			recordLeftovers(db, {
				id: crypto.randomUUID(),
				eventId: null,
				occurredAt: NOW,
				userId: null,
				entries: [
					{ productId: a, qty: 1, outcome: 'frozen' },
					{ productId: b, qty: 1, outcome: 'tossed', reason }
				]
			});
		await expect(run()()).rejects.toThrow('Choose why it was tossed');
		await expect(run('   ')()).rejects.toThrow('Choose why it was tossed');
		expect(stock(a)).toEqual({ f: 10, z: 0 });
	});

	it('rejects a bad quantity', async () => {
		await expect(
			recordLeftovers(db, {
				id: crypto.randomUUID(),
				eventId: null,
				occurredAt: NOW,
				userId: null,
				entries: [{ productId: a, qty: 1.5, outcome: 'frozen' }]
			})
		).rejects.toThrow('Quantity must be a whole number of 1 or more');
	});

	it('a write-off keeps cost and regular price at the time', async () => {
		await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: ev,
			occurredAt: NOW,
			userId: null,
			entries: [
				{ productId: b, qty: 3, outcome: 'given_away' },
				{ productId: c, qty: 2, outcome: 'tossed', reason: 'burnt' }
			]
		});
		const given = offs().find((o) => o.kind === 'given_away');
		const tossed = offs().find((o) => o.kind === 'tossed');
		expect(tossed).toMatchObject({
			kind: 'tossed',
			subject: 'product',
			qty: 2,
			cost_cents: 200,
			retail_cents: 1000,
			event_id: ev,
			reason: 'burnt'
		});
		expect(given).toMatchObject({
			kind: 'given_away',
			qty: 3,
			cost_cents: 300,
			retail_cents: 1200,
			reason: 'Leftover'
		});
	});

	it('voiding a write-off puts the stock back', async () => {
		await recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: NOW,
			userId: null,
			entries: [{ productId: c, qty: 4, outcome: 'tossed', reason: 'spoiled' }]
		});
		const id = offs()[0].id as string;
		expect(stock(c).f).toBe(6);
		await voidWriteOff(db, id, 'Mistake', NOW + 1);
		expect(stock(c).f).toBe(10);
		await expect(voidWriteOff(db, id, 'again', NOW + 2)).rejects.toThrow('This is already voided');
		await expect(voidWriteOff(db, id, ' ', NOW + 2)).rejects.toThrow();
	});

	it('voids a giveaway write-off from the sell screen', async () => {
		const [id] = await recordGiveaway(db, {
			id: 'g1',
			occurredAt: NOW,
			eventId: null,
			lines: [{ productId: a, qty: 2 }],
			userId: null
		});
		expect(stock(a).f).toBe(8);
		await voidWriteOff(db, id, 'Oops', NOW + 1);
		expect(stock(a).f).toBe(10);
	});
});
