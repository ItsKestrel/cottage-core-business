import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { AREAS } from '../../src/lib/areas';
import { createItem } from '../../src/lib/core/inventory/items';
import {
	editHistory,
	expenses,
	items,
	orders,
	sessions,
	settings,
	syncDevices,
	syncIdMatches,
	syncReceipts,
	users
} from '../../src/lib/core/db/schema';
import { createSession } from '../../src/lib/server/auth/session';
import { createBackup } from '../../src/lib/server/backup/create';
import { listBackups } from '../../src/lib/server/backup/list';
import { backupsDir } from '../../src/lib/server/backup/state';
import { CHUNK_BYTES } from '../../src/lib/server/backup/upload';
import { closeDb, getDb, rawClient } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { connectDevice, syncIds } from '../../src/lib/server/sync/devices';
import { ourVersion } from '../../src/lib/server/sync/http';
import { personColumns } from '../../src/lib/server/sync/replace';
import { isRecording } from '../../src/lib/sync/tables';
import { jpg, seedBusiness } from './helpers/business';
import { syncRequest } from './helpers/sync-http';

const dirs: string[] = [];
const newDir = () => {
	closeDb();
	const dir = mkdtempSync(join(tmpdir(), 'replace-'));
	dirs.push(dir);
	vi.stubEnv('DATA_DIR', dir);
	return dir;
};
let zip: Uint8Array;
let business: string;
let dir: string;
let token: string;
let other: string;
let identity: string;

/** A device's backup: its own business, made by its own person. */
async function deviceBackup(): Promise<Uint8Array> {
	newDir();
	await seedBusiness(getDb(), serverFiles());
	getDb()
		.update(users)
		.set({ id: 'device-person', username: 'me' })
		.where(eq(users.id, 'quinn'))
		.run();
	for (const [table, column] of personColumns())
		rawClient(getDb())
			.prepare(`update "${table}" set "${column}" = 'device-person' where "${column}" = 'quinn'`)
			.run();
	getDb().update(settings).set({ businessName: 'Device Bakery' }).run();
	business = (await syncIds(getDb())).business;
	return readFileSync((await createBackup('manual')).path);
}

beforeEach(async () => {
	zip = await deviceBackup();
	dir = newDir();
	const now = Date.now();
	for (const [id, name] of [
		['quinn', 'Quinn'],
		['sam', 'Sam']
	])
		getDb()
			.insert(users)
			.values({
				id,
				username: id,
				displayName: name,
				passwordHash: `hash-${id}`,
				pinHash: `pin-${id}`,
				areas: JSON.stringify(AREAS),
				createdAt: 1
			})
			.run();
	getDb()
		.insert(settings)
		.values({ id: 1, businessName: 'Old', currency: 'USD', timezone: 'UTC', updatedAt: 1 })
		.onConflictDoNothing()
		.run();
	await createItem(getDb(), {
		name: 'Old flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	});
	await serverFiles().write('photos', 'old.jpg', jpg(9));
	createSession(getDb(), 'sam', { userAgent: 'x', now });
	token = (await connectDevice(getDb(), { id: 'mine', userId: 'quinn', label: 'Mine', now }))!;
	other = (await connectDevice(getDb(), { id: 'other', userId: 'sam', label: 'Other', now }))!;
	getDb()
		.insert(syncReceipts)
		.values({ actionId: 'a', deviceId: 'mine', answer: '{}', at: 1 })
		.run();
	getDb().insert(syncIdMatches).values({ deviceId: 'mine', fromId: 'f', toId: 't' }).run();
	getDb()
		.insert(editHistory)
		.values({ id: 'h', kind: 'item', recordId: 'x', before: '{}', at: 1 })
		.run();
	identity = (await syncIds(getDb())).identity;
});
afterEach(() => {
	closeDb();
	vi.unstubAllEnvs();
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const id = () => randomBytes(16).toString('hex');
async function upload(bytes: Uint8Array, name = id(), size = CHUNK_BYTES) {
	const total = Math.ceil(bytes.length / size);
	let r!: Response;
	for (let i = 0; i < total; i++)
		r = await syncRequest(`/sync/replace/upload?id=${name}&index=${i}&total=${total}`, {
			token,
			headers: { 'x-sync-version': JSON.stringify(ourVersion()), 'x-sync-identity': identity },
			body: bytes.slice(i * size, (i + 1) * size)
		});
	return { name, status: r.status, body: await r.json() };
}
const replace = async (name: string, over: object = {}) => {
	const r = await syncRequest('/sync/replace', {
		token,
		body: {
			version: ourVersion(),
			identity,
			upload: name,
			person: 'device-person',
			confirm: 'REPLACE',
			...over
		}
	});
	return { status: r.status, body: await r.json() };
};
const isUntouched = async () => {
	const names = getDb().select({ name: items.name }).from(items).all();
	expect(names).toEqual([{ name: 'Old flour' }]);
	expect(await serverFiles().list('photos')).toEqual(['old.jpg']);
	expect((await syncIds(getDb())).identity).toBe(identity);
	expect(getDb().select().from(syncIdMatches).all()).toHaveLength(1);
	expect(getDb().select().from(sessions).all()).toHaveLength(1);
	expect(await isRecording(getDb())).toBe(true);
};

it("the business is the device's; people, passwords and sign-ins are the server's", async () => {
	const people = getDb().select().from(users).all();
	const signIns = getDb().select().from(sessions).all();
	const devices = getDb().select().from(syncDevices).all();
	// In several pieces, as a large one arrives.
	const sent = await upload(zip, id(), Math.ceil(zip.length / 3));
	expect(sent).toMatchObject({ status: 200, body: { done: true } });
	const r = await replace(sent.name);
	expect(r.status).toBe(200);
	expect(r.body.identity).toMatch(/^[0-9a-f]{32}$/);
	expect(r.body.identity).not.toBe(identity);
	expect(await syncIds(getDb())).toEqual({ identity: r.body.identity, business });
	expect(getDb().select().from(settings).get()!.businessName).toBe('Device Bakery');
	expect(getDb().select().from(items).where(eq(items.name, 'Old flour')).all()).toEqual([]);
	expect(await serverFiles().list('photos')).not.toContain('old.jpg');
	expect((await serverFiles().list('photos')).length).toBeGreaterThan(0);
	expect(getDb().select().from(users).all()).toEqual(people);
	expect(getDb().select().from(sessions).all()).toEqual(signIns);
	const seen = getDb().select().from(syncDevices).all();
	expect(seen.map((d) => ({ ...d, lastSyncAt: null }))).toEqual(
		devices.map((d) => ({ ...d, lastSyncAt: null }))
	);
	expect(getDb().select().from(syncReceipts).all()).toHaveLength(1);
	expect(getDb().select().from(syncIdMatches).all()).toEqual([]);
	expect(getDb().select().from(editHistory).all()).toEqual([]);
	expect(await isRecording(getDb())).toBe(true);
	expect(rawClient(getDb()).pragma('foreign_keys', { simple: true })).toBe(1);
	expect(readdirSync(join(backupsDir(), '.tmp'))).toEqual([]);
});

it("what the device's person made is now made by the connected account", async () => {
	expect(personColumns()).toEqual(
		expect.arrayContaining([
			['orders', 'created_by'],
			['stock_movements', 'created_by']
		])
	);
	await replace((await upload(zip)).name);
	const by: string[] = [];
	for (const [table, column] of personColumns())
		by.push(
			...(rawClient(getDb())
				.prepare(`select distinct "${column}" from "${table}" where "${column}" is not null`)
				.pluck()
				.all() as string[])
		);
	expect(by.length).toBeGreaterThan(2);
	expect([...new Set(by)].sort()).toEqual(['quinn']);
});

it('a before-restore backup of the old records exists', async () => {
	await replace((await upload(zip)).name);
	const [saved] = listBackups({ allInstalls: true }).filter((b) => b.kind === 'before-restore');
	const db = unzipSync(readFileSync(saved.path))['app.db'];
	expect(Buffer.from(db).includes('Old flour')).toBe(true);
});

it('other connected devices, and this one, are told the records were replaced', async () => {
	const r = await replace((await upload(zip)).name);
	const ask = async (as: string, which: string) => {
		const body = { version: ourVersion(), identity: which, since: 0, also: [] };
		return await syncRequest('/sync/receive', { token: as, body });
	};
	expect(await (await ask(other, identity)).json()).toMatchObject({ code: 'restored' });
	expect(await (await ask(token, identity)).json()).toMatchObject({ code: 'restored' });
	expect((await ask(token, r.body.identity)).status).toBe(200);
});

it('a failure while preparing leaves everything as it was', async () => {
	closeDb();
	const entries = unzipSync(zip);
	const path = join(dir, 'broken.db');
	writeFileSync(path, entries['app.db']);
	const { default: Database } = await import('better-sqlite3');
	const raw = new Database(path);
	raw.pragma('foreign_keys = OFF');
	raw.exec("UPDATE order_lines SET order_id = 'nowhere'");
	raw.close();
	entries['app.db'] = readFileSync(path);
	const sent = await upload(zipSync(entries));
	const r = await replace(sent.name);
	expect(r.status).toBe(400);
	expect(r.body.message).toMatch(/^Restore failed, nothing was changed: some records/);
	await isUntouched();
	expect(getDb().select().from(users).all()).toHaveLength(2);
});

it('without confirm=REPLACE nothing happens', async () => {
	const { name } = await upload(zip);
	for (const confirm of [undefined, 'RESTORE', true])
		expect((await replace(name, { confirm })).status).toBe(400);
	await isUntouched();
	expect(listBackups({ allInstalls: true })).toEqual([]);
});

it("a file that isn't a backup, or is from a newer version, is refused", async () => {
	expect(await upload(strToU8('not a zip'))).toMatchObject({
		status: 400,
		body: { code: 'bad-request', message: "This file is not a valid backup: it isn't a zip file." }
	});
	const entries = unzipSync(zip);
	const path = join(dir, 'newer.db');
	writeFileSync(path, entries['app.db']);
	const { default: Database } = await import('better-sqlite3');
	const raw = new Database(path);
	raw.exec("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 9999999999999)");
	raw.close();
	entries['app.db'] = readFileSync(path);
	expect(await upload(zipSync(entries))).toMatchObject({
		status: 400,
		body: { message: expect.stringMatching(/newer version/) }
	});
	expect((await replace(id())).status).toBe(400);
	expect((await replace('../../app')).status).toBe(400);
	await isUntouched();
});

it('nothing is taken without a token', async () => {
	const body = { version: ourVersion(), identity, upload: id(), person: 'x', confirm: 'REPLACE' };
	expect((await syncRequest('/sync/replace', { body })).status).toBe(401);
	const r = await syncRequest(`/sync/replace/upload?id=${id()}&index=0&total=1`, {
		headers: { 'x-sync-version': JSON.stringify(ourVersion()), 'x-sync-identity': identity },
		body: jpg(1)
	});
	expect(r.status).toBe(401);
	expect(getDb().select().from(orders).all()).toEqual([]);
	expect(getDb().select().from(expenses).all()).toEqual([]);
});
