import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import { AREAS } from '../../src/lib/areas';
import { changes, customers, syncDevices, syncReceipts, users } from '../../src/lib/core/db/schema';
import { createItem } from '../../src/lib/core/inventory/items';
import { loginLimiter, userLimiter } from '../../src/lib/server/auth/rate-limit';
import { createSession } from '../../src/lib/server/auth/session';
import { createBackup } from '../../src/lib/server/backup/create';
import { setRestoring } from '../../src/lib/server/backup/flags';
import { restoreBackup } from '../../src/lib/server/backup/restore';
import { closeDb, getDb } from '../../src/lib/server/db';
import { deviceRequest, ourVersion, syncEndpoint } from '../../src/lib/server/sync/http';
import { createOwner, createUser, setPassword } from '../../src/lib/server/users';
import { isRecording } from '../../src/lib/sync/tables';
import { actions, load } from '../../src/routes/(app)/settings/devices/+page.server';
import { handle } from '../../src/hooks.server';
import { connect, connectBody, syncRequest } from './helpers/sync-http';

let dir: string;
let ownerId: string;
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'connect-'));
	vi.stubEnv('DATA_DIR', dir);
	for (const l of [loginLimiter, userLimiter]) (l as any).failures.clear();
	ownerId = (
		await createOwner(getDb(), {
			username: 'quinn',
			displayName: 'Quinn',
			password: 'password123',
			pin: '1234',
			businessName: 'Test Bakery',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	await createUser(getDb(), {
		username: 'sam',
		displayName: 'Sam',
		password: 'helperpass1',
		areas: AREAS.filter((a) => a !== 'admin')
	});
	await createUser(getDb(), {
		username: 'robin',
		displayName: 'Robin',
		password: 'password456',
		areas: [...AREAS]
	});
});
afterEach(() => {
	closeDb();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

const refusal = async (r: Response) => ({ status: r.status, ...(await r.json()) });
const tryConnect = async (over: Record<string, unknown> = {}, o: object = {}) =>
	refusal(await syncRequest('/sync/connect', { body: connectBody(over), ...o }));
/** What every other endpoint checks first. */
async function ask(token: string, body: object) {
	const url = new URL('https://bakery.example/sync/x');
	const headers = { authorization: `Bearer ${token}` };
	const event = { url, request: new Request(url, { headers }) } as RequestEvent;
	return refusal(
		await syncEndpoint(async (e) => {
			await deviceRequest(getDb(), e, body);
			return Response.json({ code: null });
		})(event)
	);
}

it('connecting gives a token, and says whose records these are', async () => {
	await createItem(getDb(), {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	});
	const a = await connect();
	expect(a).toMatchObject({
		user: { id: ownerId, displayName: 'Quinn' },
		summary: {
			businessName: 'Test Bakery',
			items: 1,
			recipes: 0,
			orders: 0,
			sales: 0,
			empty: false
		}
	});
	expect(a.summary.latestAt).toBeGreaterThan(Date.now() - 60_000);
	expect(await isRecording(getDb())).toBe(true);
	const row = getDb().select().from(syncDevices).get()!;
	expect(row).toMatchObject({ id: 'device-0001', label: "Quinn's phone", userId: ownerId });
	expect(JSON.stringify(row)).not.toContain(a.token);
	expect(await ask(a.token, { version: ourVersion(), identity: a.identity })).toEqual({
		status: 200,
		code: null
	});
	expect(getDb().select().from(syncDevices).get()!.lastSyncAt).not.toBeNull();
});

it('a business with only its default lists is empty', async () => {
	expect((await connect()).summary).toMatchObject({ empty: true, latestAt: null });
});

describe('connecting is refused', () => {
	it('with a wrong name or password', async () => {
		for (const over of [{ password: 'nope-nope' }, { username: 'nobody' }])
			expect(await tryConnect(over)).toEqual({
				status: 401,
				code: 'sign-in',
				message: 'Wrong username or password'
			});
		expect(getDb().select().from(syncDevices).all()).toEqual([]);
	});

	it('after too many tries, even with the right password', async () => {
		for (let i = 0; i < 5; i++) await tryConnect({ password: 'nope-nope' });
		expect(await tryConnect()).toMatchObject({ status: 429, code: 'wait' });
	});

	it('for an account without access to everything', async () => {
		expect(await tryConnect({ username: 'sam', password: 'helperpass1' })).toMatchObject({
			status: 403,
			code: 'access'
		});
	});

	it('over plain http, but not on this computer', async () => {
		expect(await tryConnect({}, { origin: 'http://192.168.1.5:3000' })).toMatchObject({
			status: 400,
			code: 'https'
		});
		const r = await syncRequest('/sync/connect', {
			body: connectBody(),
			origin: 'http://localhost:3000'
		});
		expect(r.status).toBe(200);
	});

	it('from another version, saying which is older', async () => {
		const { migration, actions: a } = ourVersion();
		for (const [version, older] of [
			[{ migration: migration + 1, actions: a }, 'server'],
			[{ migration: migration - 1, actions: a + 1 }, 'device'],
			[{ migration, actions: a + 1 }, 'server']
		])
			expect(await tryConnect({ version })).toMatchObject({ status: 409, code: 'version', older });
	});

	it('for a device connected with another account', async () => {
		const first = await connect();
		expect(await tryConnect({ username: 'robin', password: 'password456' })).toMatchObject({
			status: 403,
			code: 'access'
		});
		await syncRequest('/sync/disconnect', { token: first.token, body: {} });
		await connect({ username: 'robin', password: 'password456' });
	});

	it('with anything malformed', async () => {
		for (const over of [
			{ username: 1 },
			{ password: null },
			{ deviceId: '../x' },
			{ deviceId: '' },
			{ version: null },
			{ version: { migration: 'x', actions: 1 } }
		])
			expect(await tryConnect(over)).toMatchObject({ status: 400, code: 'bad-request' });
		const r = await syncRequest('/sync/connect', { method: 'POST' });
		expect(r.status).toBe(400);
	});

	it('while a backup is being restored', async () => {
		setRestoring(true);
		try {
			const r = await syncRequest('/sync/connect', { body: connectBody() });
			expect(r.status).toBe(503);
		} finally {
			setRestoring(false);
		}
	});

	it('before the server is set up', async () => {
		getDb().delete(users).run();
		expect(await tryConnect()).toMatchObject({ status: 401, code: 'sign-in' });
	});
});

describe('a connected device is refused', () => {
	const gone = { status: 401, code: 'disconnected' };
	const ok = (identity: string) => ({ version: ourVersion(), identity });

	it('with an unknown token or none', async () => {
		const { identity } = await connect();
		expect(await ask('x'.repeat(43), ok(identity))).toMatchObject(gone);
		expect(await ask('', ok(identity))).toMatchObject(gone);
	});

	it('once disconnected', async () => {
		const { token, identity } = await connect();
		expect((await syncRequest('/sync/disconnect', { token, body: {} })).status).toBe(200);
		expect(await ask(token, ok(identity))).toMatchObject(gone);
		expect(await isRecording(getDb())).toBe(false);
	});

	it('once its account is turned off, or loses some access', async () => {
		const { token, identity } = await connect();
		const set = (v: object) => getDb().update(users).set(v).where(eq(users.id, ownerId)).run();
		set({ disabledAt: 1 });
		expect(await ask(token, ok(identity))).toMatchObject(gone);
		set({ disabledAt: null, areas: '["selling"]' });
		expect(await ask(token, ok(identity))).toMatchObject(gone);
		set({ areas: JSON.stringify(AREAS) });
		expect(await ask(token, ok(identity))).toMatchObject({ status: 200 });
	});

	it('once its password is changed, but not when someone else changes theirs', async () => {
		const { token, identity } = await connect();
		const robin = getDb().select().from(users).where(eq(users.username, 'robin')).get()!;
		await setPassword(getDb(), robin.id, 'another password');
		expect(await ask(token, ok(identity))).toMatchObject({ status: 200 });
		await setPassword(getDb(), ownerId, 'another password');
		expect(await ask(token, ok(identity))).toMatchObject(gone);
		expect(await isRecording(getDb())).toBe(false);
	});

	it('when its records are not a copy of these', async () => {
		const { token } = await connect();
		expect(await ask(token, ok('other'))).toMatchObject({ status: 409, code: 'restored' });
	});

	it('when it is another version', async () => {
		const { token, identity } = await connect();
		const version = { ...ourVersion(), actions: 0 };
		expect(await ask(token, { version, identity })).toMatchObject({
			status: 409,
			code: 'version',
			older: 'device'
		});
	});
});

it('connecting again ends the old token and keeps receipts', async () => {
	const first = await connect();
	getDb()
		.insert(syncReceipts)
		.values({ actionId: 'a', deviceId: 'device-0001', answer: '{}', at: 1 })
		.run();
	const second = await connect({ label: '  ' });
	expect(await ask(first.token, {})).toMatchObject({ code: 'disconnected' });
	expect(getDb().select().from(syncReceipts).all()).toHaveLength(1);
	expect(getDb().select().from(syncDevices).all()).toMatchObject([{ label: 'Device' }]);
	expect(second.identity).toBe(first.identity);
});

it('a cookie alone opens no /sync path, and a device token opens no page', async () => {
	const { token } = createSession(getDb(), ownerId, { userAgent: '', now: Date.now() });
	const r = await syncRequest('/sync/disconnect', { body: {}, cookies: { session: token } });
	expect(await refusal(r)).toMatchObject({ status: 401, code: 'disconnected' });
	const device = await connect();
	const url = new URL('https://bakery.example/orders');
	const event = {
		url,
		request: new Request(url, { headers: { authorization: `Bearer ${device.token}` } }),
		cookies: { get: () => undefined, set() {}, delete() {} },
		locals: {}
	};
	const thrown = await (handle as any)({ event, resolve: () => new Response('ok') }).catch(
		(e: unknown) => e
	);
	expect(thrown).toMatchObject({ status: 303, location: '/login' });
});

it('a backup file holds no token, nor any trace of one', async () => {
	await connect();
	const { tokenHash } = getDb().select().from(syncDevices).get()!;
	const { path } = await createBackup('manual');
	const file = join(dir, 'check.db');
	writeFileSync(file, unzipSync(readFileSync(path))['app.db']);
	expect(readFileSync(file).includes(tokenHash!)).toBe(false);
	const raw = new Database(file);
	expect(raw.prepare('select id, token_hash t from sync_devices').all()).toEqual([
		{ id: 'device-0001', t: null }
	]);
	raw.close();
	expect(getDb().select().from(syncDevices).get()!.tokenHash).toBe(tokenHash);
});

it('a restore gives a new identity, keeps the business, and disconnects devices', async () => {
	const before = await connect();
	getDb().insert(customers).values({ id: 'c', name: 'C', nameKey: 'c', createdAt: 1 }).run();
	const made = await createBackup('manual');
	await restoreBackup(made.path, { freshInstall: false });
	expect(await ask(before.token, {})).toMatchObject({ code: 'disconnected' });
	expect(getDb().select().from(changes).all()).toEqual([]);
	const after = await connect();
	expect(after.identity).not.toBe(before.identity);
	expect(after.business).toBe(before.business);
});

describe('the Devices page', () => {
	const event = (fields: Record<string, string>) => {
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) body.set(k, v);
		return { request: new Request('http://x', { method: 'POST', body }), locals: {} } as never;
	};
	const shown = async () => ((await load(event({}))) as { connected: object[] }).connected;

	it('lists connected devices with their last sync, and disconnects them', async () => {
		expect(await shown()).toEqual([]);
		const { token, identity } = await connect();
		expect(await shown()).toEqual([
			{
				id: 'device-0001',
				label: "Quinn's phone",
				displayName: 'Quinn',
				username: 'quinn',
				lastSync: null
			}
		]);
		await ask(token, { version: ourVersion(), identity });
		expect(await shown()).toMatchObject([{ lastSync: 'just now' }]);
		await actions.disconnect(event({ deviceId: 'device-0001' }));
		expect(await shown()).toEqual([]);
		expect(await ask(token, {})).toMatchObject({ code: 'disconnected' });
	});
});

it('every /sync endpoint but connecting asks for the token', () => {
	const found = import.meta.glob<string>('../../src/routes/sync/**/+server.ts', {
		query: '?raw',
		import: 'default',
		eager: true
	});
	expect(Object.keys(found).length).toBeGreaterThan(1);
	for (const [file, text] of Object.entries(found)) {
		expect(text, file).toMatch(/syncEndpoint\(/);
		if (!file.endsWith('/connect/+server.ts')) expect(text, file).toMatch(/device(Request|In)\(/);
	}
});
