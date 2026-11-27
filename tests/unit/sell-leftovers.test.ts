import type Database from 'better-sqlite3';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner, getUser } from '../../src/lib/server/users';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/sell/leftovers/+page.server';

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
	empty = createProduct(db, { name: 'Bar', priceCents: 300, taxable: true, forSale: true }).id;
	addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 120,
		frozen: false,
		occurredAt: Date.now() - 60_000,
		userId: null
	});
});

const locals = () => ({ user: getUser(db, ownerId), session: { id: 's', selling: true } });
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
		locals: locals(),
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
		expect(data).toMatchObject({ rows: [{ id: cookie, name: 'Cookie', fresh: 10 }], event: null });
		expect(JSON.stringify(data)).not.toMatch(/cost|margin/i);
		expect(JSON.stringify(data)).not.toContain(empty);
	});

	it('freezes and tosses, then returns to /sell with a flash', async () => {
		let thrown: { status: number; location: string } | undefined;
		try {
			await save({
				[`outcome-${cookie}`]: 'tossed',
				[`qty-${cookie}`]: '1',
				[`reason-${cookie}`]: 'Spoiled'
			});
		} catch (e) {
			thrown = e as typeof thrown;
		}
		expect(thrown).toMatchObject({ status: 303, location: '/sell' });
		expect(stockOf(cookie)).toEqual({ f: 9, z: 0 });
		expect(cookies.set).toHaveBeenCalledWith('sell-flash', 'Saved leftovers', expect.anything());
		try {
			await save({ [`outcome-${cookie}`]: 'frozen', [`qty-${cookie}`]: '3' });
		} catch {
			/* redirect */
		}
		expect(stockOf(cookie)).toEqual({ f: 6, z: 3 });
	});

	it('back to stock writes nothing, and a bad qty is refused with a message', async () => {
		await save({ [`outcome-${cookie}`]: 'stock', [`qty-${cookie}`]: '10' }).catch(() => {});
		expect(stockOf(cookie)).toEqual({ f: 10, z: 0 });
		expect(await save({ [`outcome-${cookie}`]: 'frozen', [`qty-${cookie}`]: '1.5' })).toMatchObject(
			{ status: 400 }
		);
	});
});
