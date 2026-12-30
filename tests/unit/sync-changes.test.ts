import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { dispatchLoad } from '../../src/lib/backend/dispatch';
import { pageModules } from '../../src/lib/backend/registry';
import { matchRoute } from '../../src/lib/backend/route-match';
import type { CoreDb } from '../../src/lib/core/db/types';
import {
	changes,
	customers,
	eventSupplies,
	expenseCategories,
	orderBatches,
	settings,
	syncState,
	tills
} from '../../src/lib/core/db/schema';
import { correctTill } from '../../src/lib/core/selling/till';
import { openDb, rawClient } from '../../src/lib/server/db';
import { NOT_SYNCED, rowKey, setRecording, SYNCED } from '../../src/lib/sync/tables';
import { DAY, seedBusiness, type Business } from './helpers/business';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';

let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
});
const recorded = async () =>
	(await db.select().from(changes).orderBy(changes.n).all()).map((c) => [c.tableName, c.rowKey]);
const cocoa = { id: 'c1', name: 'Robin "R" Ñ', nameKey: 'robin', createdAt: 1 };

it('every table is listed as synced or not', async () => {
	const { $client } = db as unknown as { $client: Database.Database };
	const names = $client
		.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")
		.pluck()
		.all();
	expect([...SYNCED.map((t) => t.name), ...NOT_SYNCED, '__drizzle_migrations'].sort()).toEqual(
		(names as string[]).sort()
	);
});

it('nothing is recorded while recording is off', async () => {
	await db.insert(customers).values(cocoa).run();
	expect(await recorded()).toEqual([]);
});

describe('while recording', () => {
	beforeEach(() => setRecording(db, true));

	it('an add, a change and a removal are each recorded', async () => {
		await db.insert(customers).values(cocoa).run();
		await db.update(customers).set({ phone: '1' }).where(eq(customers.id, 'c1')).run();
		await db.delete(customers).where(eq(customers.id, 'c1')).run();
		expect(await recorded()).toEqual(Array(3).fill(['customers', '["c1"]']));
	});

	it('a change of key records both', async () => {
		await db.insert(customers).values(cocoa).run();
		await db.update(customers).set({ id: 'c2' }).where(eq(customers.id, 'c1')).run();
		expect((await recorded()).slice(1).sort()).toEqual([
			['customers', '["c1"]'],
			['customers', '["c2"]']
		]);
	});

	it('a key of two columns, of words or of a number is written as rowKey writes it', async () => {
		const b = await seedBusiness(db, memoryFiles());
		await db.delete(changes).run();
		await db.update(orderBatches).set({ batches: 4 }).run();
		await db.update(settings).set({ businessName: 'Other' }).run();
		await db
			.insert(customers)
			.values({ ...cocoa, id: 'a "b" ñ/é\\', nameKey: 'x' })
			.run();
		expect(await recorded()).toEqual([
			['order_batches', rowKey([b.order, b.cookies])],
			['settings', rowKey([1])],
			['customers', rowKey(['a "b" ñ/é\\'])]
		]);
	});

	it('the time of each is kept', async () => {
		const before = Date.now();
		await db.insert(customers).values(cocoa).run();
		const { at } = (await db.select().from(changes).get())!;
		expect(at).toBeGreaterThanOrEqual(before - 1);
		expect(at).toBeLessThanOrEqual(Date.now() + 1);
	});

	it('starting again forgets what was recorded before the gap', async () => {
		await db.insert(customers).values(cocoa).run();
		await setRecording(db, false);
		await db.update(customers).set({ phone: '1' }).run();
		await setRecording(db, true);
		expect(await recorded()).toEqual([]);
		await db.update(customers).set({ phone: '2' }).run();
		// Not 2: a device that had received 1 can tell it missed something.
		expect((await db.select().from(changes).get())!.n).toBeGreaterThan(2);
	});

	it('turning it on again when it is on changes nothing', async () => {
		await db.insert(customers).values(cocoa).run();
		await setRecording(db, true);
		expect(await recorded()).toHaveLength(1);
	});
});

it('each install has an identity of its own', async () => {
	const id = async (d: CoreDb) => (await d.select().from(syncState).get())!.identity;
	expect(await id(db)).toMatch(/^[0-9a-f]{32}$/);
	expect(await id(await openTestDb())).not.toBe(await id(db));
});

it('triggers are there again after a table was rebuilt and the database reopened', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'changes-'));
	const file = join(dir, 'app.db');
	const open = openDb(file);
	const sqlite = rawClient(open);
	sqlite.exec(`PRAGMA foreign_keys = OFF;${sqlite
		.prepare("select sql from sqlite_master where name = 'customers'")
		.pluck()
		.get()
		?.toString()
		.replace('customers', 'new_customers')};
		INSERT INTO new_customers SELECT * FROM customers;
		DROP TABLE customers;
		ALTER TABLE new_customers RENAME TO customers;`);
	sqlite.exec('DROP TRIGGER sync_tills_insert');
	sqlite.exec('CREATE TRIGGER sync_tills_insert AFTER INSERT ON tills BEGIN SELECT 1; END');
	sqlite.close();
	const again = openDb(file);
	await setRecording(again, true);
	again.insert(customers).values(cocoa).run();
	again.insert(tills).values({ id: 't', key: 'day:2026-12-01', updatedAt: 1 }).run();
	expect(
		again
			.select()
			.from(changes)
			.all()
			.map((c) => c.tableName)
	).toEqual(['customers', 'tills']);
	rawClient(again).close();
	rmSync(dir, { recursive: true });
	expect(existsSync(dir)).toBe(false);
});

describe("opening pages doesn't record a change", () => {
	let b: Business;
	let ids: Record<string, string>;
	beforeEach(async () => {
		b = await seedBusiness(db, memoryFiles());
		await correctTill(db, {
			eventId: b.market,
			day: '2026-12-01',
			startCents: 100,
			countedCents: null,
			userId: null,
			now: Date.now()
		});
		ids = {
			events: b.market,
			expenses: 'none',
			inventory: b.flour,
			orders: b.order,
			package: b.cookieBox,
			products: b.cookieBox,
			recipes: b.dough,
			booth: b.sale,
			sales: b.sale,
			pack: 'none',
			sessions: 'none',
			make: b.dough
		};
		await setRecording(db, true);
	});
	const urlOf = (routeId: string) =>
		'/' +
		routeId
			.split('/')
			.filter((s) => s && !s.startsWith('('))
			.map((s, i, all) => (s.startsWith('[') ? ids[all[i - 1]] : s))
			.join('/');

	it('on any page', async () => {
		for (const [routeId, m] of Object.entries(pageModules)) {
			if (!m.load) continue;
			const path = urlOf(routeId) + (routeId.endsWith('/session') ? '?from=scratch&batches=1' : '');
			expect(matchRoute(path.split('?')[0], [routeId])).not.toBeNull();
			const r = await dispatchLoad(
				`page:${routeId}`,
				new URL(path, 'http://localhost'),
				true,
				(id, params, target) =>
					testEvent({ db, files: memoryFiles(), url: target.href, routeId: id, params })
			);
			// A 404 is a page with nothing seeded for it; nothing may break.
			if (r.type === 'error') expect([routeId, r.status]).toEqual([routeId, 404]);
			expect([routeId, await recorded()]).toEqual([routeId, []]);
		}
	});

	it("except an event's page once its day has come", async () => {
		vi.useFakeTimers({ now: Date.now() + DAY, toFake: ['Date'] });
		try {
			await dispatchLoad(
				'page:/(app)/events/[id]',
				new URL(`/events/${b.market}`, 'http://localhost'),
				true,
				(id, params, target) => testEvent({ db, url: target.href, routeId: id, params })
			);
		} finally {
			vi.useRealTimers();
		}
		expect((await db.select().from(eventSupplies).get())!.takenAt).not.toBeNull();
		expect((await recorded()).map(([t]) => t)).toContain('event_supplies');
	});
});

it('every synced key is a real key', async () => {
	expect(SYNCED.find((t) => t.name === 'order_batches')!.key).toEqual(['order_id', 'recipe_id']);
	expect(SYNCED.every((t) => t.key.length > 0)).toBe(true);
	expect(await db.select().from(expenseCategories).all()).not.toHaveLength(0);
});
