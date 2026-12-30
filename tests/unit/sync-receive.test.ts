import Database from 'better-sqlite3';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { changes, items, orders, syncDevices, users } from '../../src/lib/core/db/schema';
import type { Files } from '../../src/lib/core/files';
import { closeDb, getDb } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { connectDevice, syncIds } from '../../src/lib/server/sync/devices';
import { ourVersion } from '../../src/lib/server/sync/http';
import { changedRows, lastChange, putRows } from '../../src/lib/sync/receive';
import { isRecording, rowKey, setRecording } from '../../src/lib/sync/tables';
import type { FileInfo, ReceiveAnswer, Received } from '../../src/lib/sync/types';
import { jpg, seedBusiness, type Business } from './helpers/business';
import { clientOf, copyTestDb, openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';
import { actOn, sendAll, testDevice } from './helpers/sync-device';
import { syncRequest } from './helpers/sync-http';
import { synced } from './helpers/synced';

const item = (name: string): [string, string][] => [
	['name', name],
	['kind', 'ingredient'],
	['dimension', 'mass'],
	['displayUnit', 'g']
];

describe('rows', () => {
	let db: CoreDb;
	let files: Files;
	let b: Business;
	beforeEach(async () => {
		db = await openTestDb();
		files = memoryFiles();
		b = await seedBusiness(db, files);
		await setRecording(db, true);
	});
	const received = async (since: number, also: { table: string; key: string }[] = []) =>
		// As it arrives, through JSON.
		JSON.parse(JSON.stringify(await changedRows(db, since, also))) as Received;

	it('after sending and receiving, every synced table is the same on both sides', async () => {
		const start = await lastChange(db);
		const d = await testDevice(db, files);
		await d.act('/inventory/new', item('Cocoa'));
		await d.act(`/orders/${b.order}?/pay`, [
			['kind', 'payment'],
			['amount', '5'],
			['paymentTypeId', 'pay-cash']
		]);
		await actOn(db, files, '/inventory/new', item('Salt'));
		await actOn(db, files, `/orders/${b.order}?/delete`, []).catch(() => {});
		await sendAll(db, files, d);
		const r = await received(start);
		await putRows(d.db, r);
		expect(synced(d.db)).toEqual(synced(db));
		expect(await isRecording(d.db)).toBe(true);
		expect(r.upTo).toBe(await lastChange(db));
		expect((await received(r.upTo)).rows).toEqual([]);
	});

	it('two that swapped names, and an order whose number was taken, go in without a clash', async () => {
		const there = await copyTestDb(db);
		const start = await lastChange(db);
		const [a, z] = await db.select().from(items).limit(2).all();
		const name = async (id: string, n: { name: string; nameKey: string }) =>
			await db
				.update(items)
				.set({ name: n.name, nameKey: n.nameKey })
				.where(eq(items.id, id))
				.run();
		await name(a.id, { name: 'x', nameKey: 'x' });
		await name(z.id, a);
		await name(a.id, z);
		const order = (await db.select().from(orders).get())!;
		const next = { ...order, number: order.number + 1 };
		// The device gave the number to its own order; the server gave it to someone else's.
		await there
			.insert(orders)
			.values({ ...next, id: 'mine' })
			.run();
		await db
			.insert(orders)
			.values({ ...next, id: 'theirs' })
			.run();
		await putRows(there, await received(start, [{ table: 'orders', key: rowKey(['mine']) }]));
		expect(synced(there)).toEqual(synced(db));
	});

	it('rows asked for come back even if unchanged, or as gone', async () => {
		const at = await lastChange(db);
		const flour = (await db.select().from(items).get())!;
		const { rows } = await received(at, [
			{ table: 'items', key: `[ "${flour.id}" ]` },
			{ table: 'items', key: rowKey([flour.id]) },
			{ table: 'items', key: rowKey(['never']) },
			{ table: 'users', key: rowKey(['quinn']) },
			{ table: 'items', key: 'nonsense' }
		]);
		expect(rows).toEqual([
			{ table: 'items', key: rowKey([flour.id]), row: flour },
			{ table: 'items', key: rowKey(['never']), row: null }
		]);
	});

	it('a failed check at the end changes nothing', async () => {
		const there = await copyTestDb(db);
		const before = synced(there);
		const start = await lastChange(db);
		await actOn(db, files, '/inventory/new', item('Salt'));
		const r = await received(start);
		r.rows.push({ table: 'recipes', key: rowKey([b.cookies]), row: null });
		await expect(putRows(there, r)).rejects.toThrow();
		expect(synced(there)).toEqual(before);
		expect(await isRecording(there)).toBe(true);
	});

	it('people have no username, password, PIN or areas', async () => {
		await db.update(users).set({ disabledAt: 5 }).where(eq(users.id, 'sam')).run();
		const { people } = await received(await lastChange(db));
		expect(people).toEqual([
			{ id: 'quinn', displayName: 'Quinn', active: true },
			{ id: 'sam', displayName: 'Sam', active: false }
		]);
		const there = await openTestDb();
		await putRows(there, { upTo: 0, rows: [], people });
		await putRows(there, { upTo: 0, rows: [], people: [{ ...people[0], displayName: 'Q' }] });
		expect(await there.select().from(users).orderBy(users.id).all()).toMatchObject([
			{ id: 'quinn', displayName: 'Q', passwordHash: '', areas: '[]', disabledAt: null },
			{ id: 'sam', disabledAt: 1 }
		]);
	});

	it("a full copy is needed once changes aren't known any more, or there are too many", async () => {
		const start = await lastChange(db);
		await actOn(db, files, '/inventory/new', item('Salt'));
		const first = (await db.select().from(changes).orderBy(changes.n).get())!;
		await db.delete(changes).where(eq(changes.n, first.n)).run();
		expect(await changedRows(db, first.n, [])).not.toBeNull();
		expect(await changedRows(db, start, [])).toBeNull();
		expect(await changedRows(db, first.n + 10_000, [])).toBeNull();
		const now = await lastChange(db);
		clientOf(db)
			.exec(`WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 20001)
			INSERT INTO changes (table_name, row_key, at) SELECT 'items', json_array('i' || i), 0 FROM c`);
		expect(await changedRows(db, now, [])).toBeNull();
		expect(await changedRows(db, now + 1, [])).not.toBeNull();
	});

	it("a gap in noting changes isn't passed over", async () => {
		const since = await lastChange(db);
		await setRecording(db, false);
		await actOn(db, files, '/inventory/new', item('Salt'));
		await setRecording(db, true);
		expect(await changedRows(db, since, [])).toBeNull();
	});
});

describe('requests', () => {
	let dir: string;
	let b: Business;
	let token: string;
	let headers: Record<string, string>;
	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'receive-'));
		vi.stubEnv('DATA_DIR', dir);
		b = await seedBusiness(getDb(), serverFiles());
		token = (await connectDevice(getDb(), { id: 'd', userId: 'quinn', label: 'D', now: 1 }))!;
		headers = {
			'x-sync-version': JSON.stringify(ourVersion()),
			'x-sync-identity': (await syncIds(getDb())).identity
		};
	});
	afterEach(() => {
		closeDb();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	});
	const get = (path: string) => syncRequest(path, { token, headers });
	const post = (body: object) =>
		syncRequest('/sync/receive', {
			token,
			body: { version: ourVersion(), identity: headers['x-sync-identity'], also: [], ...body }
		});

	it('a copy opens, holds the records, and none of what is left out', async () => {
		const secrets = ['hash-of-password', 'hash-of-pin', 'name-to-sign-in'];
		getDb()
			.update(users)
			.set({ passwordHash: secrets[0], pinHash: secrets[1], username: secrets[2] })
			.where(eq(users.id, 'quinn'))
			.run();
		const { tokenHash } = getDb().select().from(syncDevices).get()!;
		const r = await get('/sync/copy');
		expect(r.status).toBe(200);
		expect(r.headers.get('x-sync-number')).toBe(String(await lastChange(getDb())));
		const bytes = Buffer.from(await r.arrayBuffer());
		for (const s of [...secrets, tokenHash!]) expect(bytes.includes(s), s).toBe(false);
		const path = join(dir, 'copy.db');
		writeFileSync(path, bytes);
		const copy = new Database(path);
		expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
		expect(copy.pragma('foreign_key_check')).toEqual([]);
		for (const t of ['sessions', 'changes', 'sync_devices', 'sync_receipts', 'edit_history'])
			expect(copy.prepare(`SELECT count(*) FROM ${t}`).pluck().get(), t).toBe(0);
		expect(copy.prepare('SELECT count(*) FROM recipes').pluck().get()).toBe(2);
		copy.close();
		expect(readdirSync(join(dir, 'sync-uploads'))).toEqual([]);

		// The number it came with is where to carry on from.
		await actOn(getDb(), serverFiles(), '/inventory/new', item('Salt'));
		const next = (await (
			await post({ since: Number(r.headers.get('x-sync-number')) })
		).json()) as Received;
		expect(next.rows.map((x) => x.row?.name)).toEqual(['Salt']);
	});

	it('a replaced photo with the same name is listed with its new hash', async () => {
		const name = `recipe-${b.cookies}.jpg`;
		const photo = (bytes: Uint8Array) =>
			actOn(getDb(), serverFiles(), `/recipes/${b.cookies}?/photo`, [], { sent: { photo: bytes } });
		await photo(jpg(1));
		const list = async () => (await (await get('/sync/files')).json()) as FileInfo[];
		const old = (await list()).find((f) => f.name === name)!;
		const since = await lastChange(getDb());
		await photo(jpg(2));
		const now = (await list()).find((f) => f.name === name)!;
		expect(now.sha256).not.toBe(old.sha256);
		const r = (await (await post({ since })).json()) as Exclude<ReceiveAnswer, { full: true }>;
		expect(r.files).toEqual([now]);
		const file = await get(`/sync/files/photos/${name}`);
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpg(2));
	});

	it('a picture an edit replaced can be fetched', async () => {
		await serverFiles().write('replaced', 'old.jpg', jpg(1));
		const file = await get('/sync/files/replaced/old.jpg');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpg(1));
	});

	it("a file that isn't there, or a path outside those folders, is refused", async () => {
		writeFileSync(join(dir, 'photos', '.hidden'), 'x');
		expect((await get('/sync/files/photos/none.jpg')).status).toBe(404);
		for (const p of [
			'sync-uploads/x',
			'backups/x',
			'photos/..%2Fapp.db',
			'photos/..%5Capp.db',
			'photos/.hidden',
			'photos/a%00b'
		])
			expect((await get(`/sync/files/${p}`)).status, p).toBe(400);
	});

	it('nothing is given without a token, or for other records', async () => {
		for (const path of ['/sync/copy', '/sync/files', '/sync/files/photos/x.jpg']) {
			expect((await syncRequest(path, { headers })).status).toBe(401);
			const other = { ...headers, 'x-sync-identity': 'other' };
			expect((await syncRequest(path, { token, headers: other })).status).toBe(409);
			expect((await syncRequest(path, { token })).status).toBe(400);
		}
	});

	it('malformed requests are refused; a number from nowhere asks for a full copy', async () => {
		for (const over of [
			{ since: -1 },
			{ since: 'x' },
			{ since: 0, also: {} },
			{ since: 0, also: [{ table: 'users', key: '["quinn"]' }] }
		])
			expect((await post(over)).status).toBe(400);
		expect(await (await post({ since: 1e9 })).json()).toEqual({ full: true });
	});

	it("notes how far a device has got, so what it has isn't kept for it", async () => {
		await actOn(getDb(), serverFiles(), '/inventory/new', item('Salt'));
		const since = await lastChange(getDb());
		await post({ since });
		expect(getDb().select().from(syncDevices).get()!.receivedN).toBe(since);
	});
});
