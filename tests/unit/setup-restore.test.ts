import { isRedirect } from '@sveltejs/kit';
import {
	copyFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDb, getDb } from '../../src/lib/server/db';
import { createBackup, type Made } from '../../src/lib/server/backup/create';
import { listBackups } from '../../src/lib/server/backup/list';
import { backupsDir, readState } from '../../src/lib/server/backup/state';
import { hasOwner } from '../../src/lib/server/settings';
import { authenticate, createOwner } from '../../src/lib/server/users';
import { actions, load } from '../../src/routes/setup/restore/+page.server';
import { POST as uploadChunk } from '../../src/routes/setup/restore/upload/+server';

type Fn = (e: unknown) => any;

let oldDir: string;
let dir: string;
let nas: string;
const savedEnv = { DATA_DIR: process.env.DATA_DIR, BACKUP_COPY_DIR: process.env.BACKUP_COPY_DIR };

function restoreEnv(key: keyof typeof savedEnv) {
	if (savedEnv[key] === undefined) delete process.env[key];
	else process.env[key] = savedEnv[key];
}

// 2026-11-27 03:00 and 2026-11-28 03:00 in America/Chicago (UTC-6)
const T2 = Date.UTC(2026, 10, 27, 9, 0);
const T3 = Date.UTC(2026, 10, 28, 9, 0);

const OWNER = {
	username: 'baker',
	displayName: 'Baker',
	password: 'password123',
	pin: '1234',
	businessName: 'Crumb & Co',
	currency: 'USD',
	timezone: 'America/Chicago'
};

let onNas: Made;
let onDisk: Made;
let oldInstall: string;

beforeEach(async () => {
	oldDir = mkdtempSync(join(tmpdir(), 'cfa-setup-restore-old-'));
	dir = mkdtempSync(join(tmpdir(), 'cfa-setup-restore-'));
	nas = mkdtempSync(join(tmpdir(), 'cfa-setup-restore-nas-'));
	// the old server, whose disk dies: its backups were copied to the NAS
	process.env.DATA_DIR = oldDir;
	process.env.BACKUP_COPY_DIR = nas;
	await createOwner(getDb(), OWNER);
	onNas = await createBackup('manual', { now: T3 });
	onDisk = await createBackup('daily', { now: T2 });
	oldInstall = readState().installId;
	closeDb();
	// the new server: an empty volume, the same NAS folder, and one backup copied in by hand
	process.env.DATA_DIR = dir;
	copyFileSync(onDisk.path, join(backupsDir(), onDisk.name));
	rmSync(join(nas, onDisk.name));
});

afterEach(() => {
	closeDb();
	restoreEnv('DATA_DIR');
	restoreEnv('BACKUP_COPY_DIR');
	for (const d of [oldDir, dir, nas]) rmSync(d, { recursive: true, force: true });
});

const cookies = { delete: () => {}, set: () => {}, get: () => undefined };
const locals = { user: null, session: null };

function act(name: keyof typeof actions, values: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions[name] as unknown as Fn)({
		request: new Request('http://localhost/setup/restore', { method: 'POST', body: fd }),
		url: new URL('http://localhost/setup/restore'),
		cookies,
		locals
	});
}

async function outcome(p: () => unknown) {
	try {
		return { result: (await p()) as any };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e as { status: number; location: string } };
		throw e;
	}
}

const post = (query: string, body: Uint8Array) =>
	(uploadChunk as unknown as Fn)({
		url: new URL(`http://localhost/setup/restore/upload?${query}`),
		request: new Request('http://localhost/x', { method: 'POST', body: body as BodyInit }),
		locals
	}) as Promise<Response>;

describe('restore on a fresh install', () => {
	it('reads each manifest once, until the zip changes', async () => {
		const names = async () =>
			(((await (load as unknown as Fn)({ locals })) as any).rows as any[]).map(
				(r) => r.businessName
			);
		const path = join(nas, onNas.name);
		const at = 1_790_000_000; // whole seconds, so setting it again gives the same time exactly
		utimesSync(path, at, at);
		expect(await names()).toEqual(['Crumb & Co', 'Crumb & Co']);
		// overwrite the NAS zip with junk of the same size and modified time: a re-read would
		// find no manifest, so a name still shown came from the first read
		writeFileSync(path, Buffer.alloc(statSync(path).size, 1));
		utimesSync(path, at, at);
		expect(await names()).toEqual(['Crumb & Co', 'Crumb & Co']);
		// a changed file is read again
		utimesSync(path, at, at + 5);
		expect(await names()).toEqual(['', 'Crumb & Co']);
	});

	it('lists backups from every install in both folders', async () => {
		expect(hasOwner(getDb())).toBe(false);
		expect(readState().installId).not.toBe(oldInstall);
		const data = (await (load as unknown as Fn)({ locals })) as any;
		expect(data.rows).toEqual([
			{
				name: onNas.name,
				dateText: 'Nov 28, 3:00 AM',
				kindLabel: 'Manual',
				businessName: 'Crumb & Co',
				onNas: true
			},
			{
				name: onDisk.name,
				dateText: 'Nov 27, 3:00 AM',
				kindLabel: 'Daily',
				businessName: 'Crumb & Co',
				onNas: false
			}
		]);
		expect(data.copyConfigured).toBe(true);

		// "on NAS" means only on the NAS, as on Settings
		copyFileSync(onNas.path, join(backupsDir(), onNas.name));
		const again = (await (load as unknown as Fn)({ locals })) as any;
		expect(again.rows.map((r: any) => r.onNas)).toEqual([false, false]);
	});

	it('restore on a fresh install brings back the owner and skips before-restore', async () => {
		const confirm = await act('confirm', { name: onNas.name });
		expect(confirm.confirm).toMatchObject({
			name: onNas.name,
			kindLabel: 'Manual',
			businessName: 'Crumb & Co',
			// dated by its name, like the list
			dateText: 'Nov 28, 2026, 3:00 AM'
		});

		const typo = await outcome(() => act('restore', { name: onNas.name, confirmText: 'restore' }));
		expect(typo.result.status).toBe(400);
		expect(hasOwner(getDb())).toBe(false);

		const out = await outcome(() => act('restore', { name: onNas.name, confirmText: 'RESTORE' }));
		expect(out.redirect?.status).toBe(303);
		expect(out.redirect?.location).toBe(
			`/login?restored=${encodeURIComponent(new Date(T3).toISOString())}`
		);
		expect(hasOwner(getDb())).toBe(true);
		// the owner signs in with the old username and password
		expect(await authenticate(getDb(), 'baker', 'password123')).toMatchObject({
			areas: ['selling', 'orders', 'kitchen', 'inventory', 'money', 'admin']
		});
		expect(listBackups({ allInstalls: true }).map((b) => b.kind)).not.toContain('before-restore');
		// this server keeps its own install ID
		expect(readState().installId).not.toBe(oldInstall);
	});

	it('upload works without a session while no owner exists', async () => {
		const zip = new Uint8Array(readFileSync(onNas.path));
		const half = Math.ceil(zip.length / 2);
		const id = 'abcdef0123456789abcdef0123456789';
		expect(await (await post(`id=${id}&index=0&total=2`, zip.slice(0, half))).json()).toEqual({
			done: false
		});
		expect(await (await post(`id=${id}&index=1&total=2`, zip.slice(half))).json()).toEqual({
			done: true
		});
		const bad = await post(`id=${id}&total=1`, zip);
		expect(bad.status).toBe(400);
		expect((await bad.json()).message).toBe('Bad chunk number');

		const confirm = await act('confirm', { uploadId: id });
		expect(confirm.confirm).toMatchObject({
			uploadId: id,
			businessName: 'Crumb & Co',
			// an upload has no name and there is no business time zone yet, so the zone is named
			dateText: 'Nov 28, 2026, 9:00 AM UTC'
		});
		const out = await outcome(() => act('restore', { uploadId: id, confirmText: 'RESTORE' }));
		expect(out.redirect?.location).toMatch(/^\/login\?restored=/);
		expect(hasOwner(getDb())).toBe(true);
		expect(existsSync(join(backupsDir(), '.tmp', `upload-${id}.zip`))).toBe(false);
	});

	it('refuses every step once an owner exists', async () => {
		await createOwner(getDb(), { ...OWNER, username: 'newbaker', businessName: 'New Co' });
		const zip = new Uint8Array(readFileSync(onNas.path));

		const loaded = await outcome(() => (load as unknown as Fn)({ locals }));
		expect(loaded.redirect).toMatchObject({ status: 303, location: '/login' });
		const confirm = await outcome(() => act('confirm', { name: onNas.name }));
		expect(confirm.redirect).toMatchObject({ status: 303, location: '/login' });
		const restore = await outcome(() =>
			act('restore', { name: onNas.name, confirmText: 'RESTORE' })
		);
		expect(restore.redirect).toMatchObject({ status: 303, location: '/login' });
		const upload = await post('id=abcdef0123456789abcdef0123456789&index=0&total=1', zip);
		expect(upload.status).toBe(403);

		// nothing was restored: the new owner is still the only one
		expect(await authenticate(getDb(), 'baker', 'password123')).toBeNull();
		expect(await authenticate(getDb(), 'newbaker', 'password123')).toMatchObject({
			areas: ['selling', 'orders', 'kitchen', 'inventory', 'money', 'admin']
		});
	});
});
