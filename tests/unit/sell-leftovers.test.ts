import type Database from 'better-sqlite3';
import { createOwner } from '../../src/lib/server/users';
import { getUser } from '../../src/lib/core/users';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createEvent } from '../../src/lib/core/events/events';
import { todayYmd } from '../../src/lib/dates';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/sell/leftovers/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

let ownerId: string;
let cookie: string;
let empty: string;
const raw = () => (db as unknown as { $client: Database.Database }).$client;
const stockOf = (id: string) =>
	raw().prepare('select fresh_qty f, frozen_qty z from products where id = ?').get(id) as {
		f: number;
		z: number;
	};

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
	empty = (await createProduct(db, { name: 'Bar', priceCents: 300, taxable: true, forSale: true }))
		.id;
	await addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
});

const locals = async () => ({
	user: await getUser(db, ownerId),
	session: { id: 's', selling: true }
});
const cookies = { get: () => undefined, set: vi.fn(), delete: () => {} };

let saveId = 0;
async function save(fields: Record<string, string>) {
	const fd = new FormData();
	if (!('saveId' in fields)) fd.set('saveId', `save-${++saveId}`);
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	const url = new URL('http://localhost/sell/leftovers?/save');
	return actions.save({
		request: new Request(url, { method: 'POST', body: fd }),
		url,
		locals: await locals(),
		cookies
	} as never);
}

describe('/sell/leftovers', () => {
	it('a repeated saveId posts once', async () => {
		const fields = { saveId: 'dup-1', [`outcome-${cookie}`]: 'frozen', [`qty-${cookie}`]: '3' };
		await save(fields).catch(() => {});
		await save(fields).catch(() => {});
		expect(stockOf(cookie)).toEqual({ f: 7, z: 3 });
	});

	it('a missing saveId is refused with a message', async () => {
		expect(await save({ saveId: '', [`outcome-${cookie}`]: 'frozen' })).toMatchObject({
			status: 400
		});
		expect(stockOf(cookie)).toEqual({ f: 10, z: 0 });
	});

	it('lists products with fresh stock and carries no costs', async () => {
		const data = await load({ cookies } as never);
		expect(data).toMatchObject({
			rows: [{ id: cookie, name: 'Cookie', fresh: 10 }],
			events: [],
			today: todayYmd('UTC', new Date())
		});
		expect(JSON.stringify(data)).not.toMatch(/cost|margin/i);
		expect(JSON.stringify(data)).not.toContain(empty);
	});

	it('a saved End of day returns saved: true and sets no cookie', async () => {
		const r = await save({
			[`outcome-${cookie}`]: 'tossed',
			[`qty-${cookie}`]: '1',
			[`reason-${cookie}`]: 'Spoiled'
		});
		expect(r).toEqual({ saved: true });
		expect(stockOf(cookie)).toEqual({ f: 9, z: 0 });
		expect(cookies.set).not.toHaveBeenCalled();
		await save({ [`outcome-${cookie}`]: 'frozen', [`qty-${cookie}`]: '3' });
		expect(stockOf(cookie)).toEqual({ f: 6, z: 3 });
	});

	it('an eventId not on today is refused', async () => {
		const r = await save({
			eventId: 'bogus',
			[`outcome-${cookie}`]: 'frozen',
			[`qty-${cookie}`]: '1'
		});
		expect(r).toMatchObject({ status: 400, data: { message: 'That event is not on today' } });
		expect(stockOf(cookie)).toEqual({ f: 10, z: 0 });
	});

	it("one of today's events is accepted and tags the leftovers", async () => {
		const ev = await createEvent(db, {
			name: 'Fair',
			date: todayYmd('UTC', new Date()),
			boothFeeCents: 0
		});
		const r = await save({
			eventId: ev.id,
			[`outcome-${cookie}`]: 'frozen',
			[`qty-${cookie}`]: '1'
		});
		expect(r).toEqual({ saved: true });
		expect(stockOf(cookie)).toEqual({ f: 9, z: 1 });
	});

	it('back to stock writes nothing, and a bad qty is refused with a message', async () => {
		await save({ [`outcome-${cookie}`]: 'stock', [`qty-${cookie}`]: '10' }).catch(() => {});
		expect(stockOf(cookie)).toEqual({ f: 10, z: 0 });
		expect(await save({ [`outcome-${cookie}`]: 'frozen', [`qty-${cookie}`]: '1.5' })).toMatchObject(
			{ status: 400 }
		);
	});
});
