import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDb, getDb } from '../../src/lib/server/db';
import { createBackup } from '../../src/lib/server/backup/create';
import { listBackups } from '../../src/lib/server/backup/list';
import { isRestoring } from '../../src/lib/server/backup/restore';
import { backupsDir, readState, writeState } from '../../src/lib/server/backup/state';
import { appendChunk, cleanStaleUploads } from '../../src/lib/server/backup/upload';
import { createOwner } from '../../src/lib/server/users';
import { actions, load } from '../../src/routes/(app)/settings/backup/+page.server';
import { GET as download } from '../../src/routes/(app)/settings/backup/download/[name]/+server';
import { POST as uploadChunk } from '../../src/routes/(app)/settings/backup/upload/+server';
import { load as loginLoad } from '../../src/routes/login/+page.server';

type Fn = (e: unknown) => any;

let dir: string;
let nas: string;
const savedEnv = { DATA_DIR: process.env.DATA_DIR, BACKUP_COPY_DIR: process.env.BACKUP_COPY_DIR };

function restoreEnv(key: keyof typeof savedEnv) {
	if (savedEnv[key] === undefined) delete process.env[key];
	else process.env[key] = savedEnv[key];
}

// 2026-11-26 21:12, 2026-11-27 03:00, 2026-11-28 03:00 in America/Chicago (UTC-6)
const T1 = Date.UTC(2026, 10, 27, 3, 12);
const T2 = Date.UTC(2026, 10, 27, 9, 0);
const T3 = Date.UTC(2026, 10, 28, 9, 0);

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'cfa-backup-page-'));
	nas = mkdtempSync(join(tmpdir(), 'cfa-backup-page-nas-'));
	process.env.DATA_DIR = dir;
	delete process.env.BACKUP_COPY_DIR;
	await createOwner(getDb(), {
		username: 'baker',
		displayName: 'Baker',
		password: 'password123',
		pin: '1234',
		businessName: 'Crumb & Co',
		currency: 'USD',
		timezone: 'America/Chicago'
	});
});

afterEach(() => {
	closeDb();
	restoreEnv('DATA_DIR');
	restoreEnv('BACKUP_COPY_DIR');
	rmSync(dir, { recursive: true, force: true });
	rmSync(nas, { recursive: true, force: true });
});

const cookies = { delete: () => {}, set: () => {}, get: () => undefined };

function act(name: keyof typeof actions, values: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions[name] as unknown as Fn)({
		request: new Request('http://localhost/settings/backup', { method: 'POST', body: fd }),
		url: new URL('http://localhost/settings/backup'),
		cookies
	});
}

async function outcome(p: Promise<unknown>) {
	try {
		return { result: (await p) as any };
	} catch (e) {
		if (isRedirect(e)) return { redirect: e as { status: number; location: string } };
		throw e;
	}
}

async function httpStatus(p: () => unknown): Promise<number> {
	try {
		const res = (await p()) as Response;
		return res.status;
	} catch (e) {
		if (isHttpError(e)) return e.status;
		throw e;
	}
}

describe('Settings → Backup page', () => {
	it('load lists this install backups newest first with labels', async () => {
		await createBackup('before-update', { now: T1 });
		await createBackup('daily', { now: T2 });
		const latest = await createBackup('manual', { now: T3 });
		// another install's backup is not listed
		writeFileSync(join(backupsDir(), 'cottage-backup-00000000-2026-11-28-0400-daily.zip'), 'x');
		// this install's backup found only in the NAS folder
		process.env.BACKUP_COPY_DIR = nas;
		const install = readState().installId.slice(0, 8);
		const nasOnly = `cottage-backup-${install}-2026-11-25-0300-daily.zip`;
		writeFileSync(join(nas, nasOnly), 'nas-bytes');

		const data = (await (load as unknown as Fn)({})) as any;
		expect(data.rows.map((r: any) => r.name)).toEqual([
			latest.name,
			expect.stringContaining('daily'),
			expect.stringContaining('before-update'),
			nasOnly
		]);
		expect(data.rows.map((r: any) => r.kindLabel)).toEqual([
			'Manual',
			'Daily',
			'Before update',
			'Daily'
		]);
		expect(data.rows[0].dateText).toBe('Nov 28, 3:00 AM');
		expect(data.rows[2].dateText).toBe('Nov 26, 9:12 PM');
		expect(data.rows.map((r: any) => r.onNas)).toEqual([false, false, false, true]);
		expect(data.rows[0].sizeText).toMatch(/^\d+(\.\d)? (KB|MB)$/);
		expect(data.copyConfigured).toBe(true);
		expect(data.running).toBe(false);
		expect(data.last.ok).toBe(true);
	});

	it('the Last backup tile reads tick first, or failed with the reason and no NAS line', async () => {
		process.env.BACKUP_COPY_DIR = nas;
		writeState({ lastSuccessAt: Date.now(), copyOk: true });
		let data = (await (load as unknown as Fn)({})) as any;
		expect(data.last.text).toMatch(/^✓ Today \d{1,2}:\d{2} [AP]M$/);
		expect(data.last).toMatchObject({ ok: true, copy: 'Copied to NAS', failure: null });

		writeState({ lastSuccessAt: T2, lastFailureAt: T3, lastFailure: 'disk full', copyOk: true });
		data = (await (load as unknown as Fn)({})) as any;
		expect(data.last).toMatchObject({
			text: '✕ Failed Nov 28, 3:00 AM',
			ok: false,
			copy: null,
			failure: 'The backup at Nov 28, 3:00 AM failed: disk full'
		});

		writeState({ lastSuccessAt: null, lastFailureAt: null });
		data = (await (load as unknown as Fn)({})) as any;
		expect(data.last).toMatchObject({ text: 'Never', ok: true });
	});

	it('load gives savedCount and the newest backup size text', async () => {
		const empty = (await (load as unknown as Fn)({})) as any;
		expect(empty.savedCount).toBe(0);
		expect(empty.newestSizeText).toBeNull();
		await createBackup('daily', { now: T2 });
		await createBackup('manual', { now: T3 });
		const data = (await (load as unknown as Fn)({})) as any;
		expect(data.savedCount).toBe(2);
		expect(data.newestSizeText).toBe(data.rows[0].sizeText);
		expect(data.newestSizeText).toMatch(/^\d+(\.\d)? (KB|MB)$/);
	});

	it('backup action makes a manual backup', async () => {
		const out = await act('backup', {});
		expect(out.status ?? 200).toBe(200);
		const rows = listBackups({ allInstalls: false });
		expect(rows.map((r) => r.kind)).toEqual(['manual']);
	});

	it('backup action returns 409 when busy', async () => {
		const first = createBackup('manual');
		const out = await act('backup', {});
		await first;
		expect(out.status).toBe(409);
		expect(out.data.message).toBe('A backup is already running');
	});

	it('confirm shows the manifest of a listed backup', async () => {
		const made = await createBackup('manual', { now: T3 });
		const out = await act('confirm', { name: made.name });
		expect(out.confirm).toMatchObject({
			name: made.name,
			kindLabel: 'Manual',
			businessName: 'Crumb & Co',
			receipts: 0,
			photos: 0,
			dateText: 'Nov 28, 2026, 3:00 AM'
		});
		const bad = await act('confirm', { name: '../state.json' });
		expect(bad.status).toBe(404);
	});

	it('restore requires typing RESTORE', async () => {
		const made = await createBackup('manual');
		const out = await outcome(act('restore', { name: made.name, confirmText: 'restore' }));
		expect(out.redirect).toBeUndefined();
		expect(out.result.status).toBe(400);
		expect(isRestoring()).toBe(false);
		// nothing was changed: no before-restore backup was taken
		expect(listBackups({ allInstalls: false }).map((r) => r.kind)).toEqual(['manual']);
	});

	it('restore action redirects to /login?restored=', async () => {
		const made = await createBackup('manual', { now: T3 });
		const out = await outcome(act('restore', { name: made.name, confirmText: 'RESTORE' }));
		expect(out.redirect?.status).toBe(303);
		expect(out.redirect?.location).toBe(
			`/login?restored=${encodeURIComponent(new Date(T3).toISOString())}`
		);
		expect(listBackups({ allInstalls: false }).map((r) => r.kind)).toContain('before-restore');
	});

	it('login shows the restored notice in the business time zone', async () => {
		const url = new URL(
			`http://localhost/login?restored=${encodeURIComponent(new Date(T3).toISOString())}`
		);
		const data = (await (loginLoad as unknown as Fn)({ url })) as any;
		expect(data.restored).toBe('Nov 28, 2026, 3:00 AM');
		const junk = (await (loginLoad as unknown as Fn)({
			url: new URL('http://localhost/login?restored=<script>')
		})) as any;
		expect(junk.restored).toBeNull();
	});

	it('download 404s for a name not in the list', async () => {
		await createBackup('manual');
		const install = readState().installId.slice(0, 8);
		for (const name of [
			'../state.json',
			'state.json',
			`cottage-backup-${install}-2020-01-01-0300-daily.zip`
		]) {
			expect(await httpStatus(() => (download as unknown as Fn)({ params: { name } }))).toBe(404);
		}
	});

	it('download 404s for a listed backup removed before it is sent', async () => {
		const made = await createBackup('manual');
		const listed = listBackups({ allInstalls: false });
		rmSync(made.path); // pruned after it was listed
		const list = await import('../../src/lib/server/backup/list');
		const spy = vi.spyOn(list, 'listBackups').mockReturnValueOnce(listed);
		expect(
			await httpStatus(() => (download as unknown as Fn)({ params: { name: made.name } }))
		).toBe(404);
		expect(spy).toHaveBeenCalledOnce();
		spy.mockRestore();
	});

	it('download sends no-store and attachment headers', async () => {
		const made = await createBackup('manual');
		const res = (await (download as unknown as Fn)({ params: { name: made.name } })) as Response;
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('application/zip');
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${made.name}"`);
		const body = new Uint8Array(await res.arrayBuffer());
		expect(body.length).toBe(made.bytes);
	});
});

describe('chunked upload', () => {
	const ID = 'a1b2c3d4e5f60718';

	const post = (query: string, body: Uint8Array) =>
		(uploadChunk as unknown as Fn)({
			url: new URL(`http://localhost/settings/backup/upload?${query}`),
			request: new Request('http://localhost/x', { method: 'POST', body: body as BodyInit })
		}) as Promise<Response>;

	it('the upload endpoint refuses a missing or non-integer index or total', async () => {
		// a whole, valid backup, so only the chunk numbers can be the reason for refusing it
		const zip = new Uint8Array(readFileSync((await createBackup('manual')).path));
		const id = 'abcdef0123456789abcdef0123456781';
		for (const q of [
			`id=${id}&total=1`,
			`id=${id}&index=0`,
			`id=${id}&index=&total=1`,
			`id=${id}&index=0x0&total=1`,
			`id=${id}&index=0&total=1.0`
		]) {
			const res = await post(q, zip);
			expect(res.status).toBe(400);
			expect((await res.json()).message).toBe('Bad chunk number');
		}
	});

	it('the upload endpoint takes a backup in chunks, then confirm reads it by id', async () => {
		const made = await createBackup('manual', { now: T3 });
		const zip = new Uint8Array(readFileSync(made.path));
		const half = Math.ceil(zip.length / 2);
		const id = 'abcdef0123456789abcdef0123456789';
		expect((await post(`id=${id}&index=1&total=2`, zip.slice(half))).status).toBe(400);
		expect((await post(`id=../x&index=0&total=2`, zip.slice(0, half))).status).toBe(400);
		const first = await post(`id=${id}&index=0&total=2`, zip.slice(0, half));
		expect(await first.json()).toEqual({ done: false });
		const last = await post(`id=${id}&index=1&total=2`, zip.slice(half));
		expect(await last.json()).toEqual({ done: true });
		const out = await act('confirm', { uploadId: id });
		expect(out.confirm).toMatchObject({ uploadId: id, kindLabel: 'Manual' });
	});

	it('the upload endpoint refuses a file that is not a backup', async () => {
		const id = 'abcdef0123456789abcdef0123456780';
		const res = await post(`id=${id}&index=0&total=1`, new TextEncoder().encode('not a zip'));
		expect(res.status).toBe(400);
		expect((await res.json()).message).toMatch(/not a valid backup/);
		expect((await act('confirm', { uploadId: id })).status).toBe(404);
	});

	it('appendChunk assembles three chunks in order and rejects out-of-order', () => {
		const enc = (s: string) => new TextEncoder().encode(s);
		expect(appendChunk(ID, 0, 3, enc('one-'))).toEqual({ done: false });
		expect(() => appendChunk(ID, 2, 3, enc('three'))).toThrow();
		expect(appendChunk(ID, 1, 3, enc('two-'))).toEqual({ done: false });
		const last = appendChunk(ID, 2, 3, enc('three'));
		expect(last.done).toBe(true);
		expect(readFileSync(last.path!, 'utf8')).toBe('one-two-three');
		// a chunk for an unknown upload, or a bad id, is refused
		expect(() => appendChunk('ffffffffffffffff', 1, 3, enc('x'))).toThrow();
		expect(() => appendChunk('../../etc', 0, 1, enc('x'))).toThrow();
	});

	it('starting an upload removes every other unfinished upload', () => {
		const enc = (s: string) => new TextEncoder().encode(s);
		const other = 'bbbbbbbbbbbbbbbb';
		expect(appendChunk(other, 0, 2, enc('half-'))).toEqual({ done: false });
		const tmp = join(backupsDir(), '.tmp');
		const finished = join(tmp, 'upload-cccccccccccccccc.zip');
		writeFileSync(finished, 'a finished upload waiting to be confirmed');
		expect(existsSync(join(tmp, `upload-${other}.part`))).toBe(true);

		expect(appendChunk(ID, 0, 2, enc('new-'))).toEqual({ done: false });
		expect(existsSync(join(tmp, `upload-${other}.part`))).toBe(false);
		expect(existsSync(join(tmp, `upload-${ID}.part`))).toBe(true);
		expect(existsSync(finished)).toBe(true);
		// the dropped upload can't carry on
		expect(() => appendChunk(other, 1, 2, enc('rest'))).toThrow('Chunk out of order');
		expect(appendChunk(ID, 1, 2, enc('rest')).done).toBe(true);
	});

	it('cleanStaleUploads removes old parts only', () => {
		const tmp = join(backupsDir(), '.tmp');
		mkdirSync(tmp, { recursive: true });
		const now = Date.now();
		const old = join(tmp, 'upload-1111111111111111.part');
		const fresh = join(tmp, 'upload-2222222222222222.part');
		const other = join(tmp, 'cottage-backup-x.zip.part');
		for (const f of [old, fresh, other]) writeFileSync(f, 'x');
		const twoHoursAgo = (now - 2 * 60 * 60 * 1000) / 1000;
		utimesSync(old, twoHoursAgo, twoHoursAgo);
		utimesSync(other, twoHoursAgo, twoHoursAgo);
		cleanStaleUploads(now);
		expect(existsSync(old)).toBe(false);
		expect(existsSync(fresh)).toBe(true);
		expect(existsSync(other)).toBe(true);
	});
});
