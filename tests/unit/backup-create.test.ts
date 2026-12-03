import Database from 'better-sqlite3';
import { unzipSync, strFromU8 } from 'fflate';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import {
	BackupBusyError,
	copySeam,
	createBackup,
	createBackupSync,
	isBackupRunning,
	SENTINEL
} from '../../src/lib/server/backup/create';
import {
	BackupStateError,
	backupsDir,
	readState,
	writeState
} from '../../src/lib/server/backup/state';

let dir: string;
const savedEnv = { DATA_DIR: process.env.DATA_DIR, BACKUP_COPY_DIR: process.env.BACKUP_COPY_DIR };

function restoreEnv(key: keyof typeof savedEnv) {
	if (savedEnv[key] === undefined) delete process.env[key];
	else process.env[key] = savedEnv[key];
}

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "cfa-backup-o'q-"));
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
	mkdirSync(join(dir, 'receipts'), { recursive: true });
	writeFileSync(join(dir, 'receipts', 'r1.jpg'), 'receipt-bytes');
	mkdirSync(join(dir, 'photos'), { recursive: true });
	writeFileSync(join(dir, 'photos', 'p1.webp'), 'photo-bytes');
});

afterEach(() => {
	closeDb();
	restoreEnv('DATA_DIR');
	restoreEnv('BACKUP_COPY_DIR');
	rmSync(dir, { recursive: true, force: true });
});

const install = () => readState().installId.slice(0, 8);

describe('backup state', () => {
	it('creates the install ID only when there is no state file', () => {
		const file = join(backupsDir(), 'state.json');
		rmSync(file, { force: true });
		const id = readState().installId;
		expect(id).toMatch(/^[0-9a-f]{32}$/);
		expect(readState().installId).toBe(id);
		expect(JSON.parse(readFileSync(file, 'utf8')).installId).toBe(id);
	});

	it('an unreadable state file throws and is left alone, never re-IDed', async () => {
		const file = join(backupsDir(), 'state.json');
		for (const bad of ['{ not json', '{"lastFailure": null}', 'null']) {
			writeFileSync(file, bad);
			expect(() => readState()).toThrow(BackupStateError);
			expect(() => readState()).toThrow(/^Backup state file is unreadable/);
			await expect(createBackup('manual')).rejects.toThrow(BackupStateError);
			expect(readFileSync(file, 'utf8')).toBe(bad);
		}
	});
});

describe('createBackup', () => {
	it('clears an earlier before-update failure on success', async () => {
		writeState({ beforeUpdateFailure: 'disk full' });
		await createBackup('manual');
		expect(readState().beforeUpdateFailure).toBeNull();
	});

	it('makes a zip with app.db, receipts, photos and manifest', async () => {
		const made = await createBackup('manual');
		expect(made.path).toBe(join(backupsDir(), made.name));
		expect(made.bytes).toBe(statSync(made.path).size);
		expect(made.copied).toBeNull();

		const entries = unzipSync(readFileSync(made.path));
		expect(Object.keys(entries).sort()).toEqual([
			'app.db',
			'manifest.json',
			'photos/p1.webp',
			'receipts/r1.jpg'
		]);
		expect(strFromU8(entries['receipts/r1.jpg'])).toBe('receipt-bytes');
		expect(strFromU8(entries['photos/p1.webp'])).toBe('photo-bytes');

		const dbFile = join(dir, 'extracted.db');
		writeFileSync(dbFile, entries['app.db']);
		const snap = new Database(dbFile, { readonly: true });
		const owner = snap
			.prepare('SELECT username FROM users WHERE areas LIKE \'%"admin"%\'')
			.get() as {
			username: string;
		};
		snap.close();
		expect(owner.username).toBe('baker');

		const manifest = JSON.parse(strFromU8(entries['manifest.json']));
		expect(manifest).toMatchObject({
			format: 1,
			kind: 'manual',
			businessName: 'Crumb & Co',
			receipts: 1,
			photos: 1
		});
		expect(typeof manifest.appMigration).toBe('number');
		expect(new Date(manifest.createdAt).toISOString()).toBe(manifest.createdAt);

		const state = readState();
		expect(state.lastSuccessName).toBe(made.name);
		expect(state.lastSuccessAt).not.toBeNull();
		expect(readdirSync(join(backupsDir(), '.tmp'))).toEqual([]);
	});

	it('name uses install id and business time', async () => {
		// 15:12 UTC is 09:12 in Chicago (CST, UTC-6)
		const now = Date.UTC(2026, 10, 28, 15, 12);
		const made = await createBackup('manual', { now });
		expect(install()).toMatch(/^[0-9a-f]{8}$/);
		expect(made.name).toBe(`cottage-backup-${install()}-2026-11-28-0912-manual.zip`);
	});

	it('createBackupSync makes the same kind of backup', () => {
		const made = createBackupSync('before-update');
		expect(made.name).toMatch(/-before-update\.zip$/);
		expect(Object.keys(unzipSync(readFileSync(made.path)))).toContain('app.db');
	});

	it('copies to BACKUP_COPY_DIR when set', async () => {
		const copy = join(dir, 'nas');
		mkdirSync(copy);
		process.env.BACKUP_COPY_DIR = copy;
		const made = await createBackup('manual');
		expect(made.copied).toBe(true);
		expect(statSync(join(copy, made.name)).size).toBe(made.bytes);
		const state = readState();
		expect(state.copyOk).toBe(true);
		expect(state.copyError).toBeNull();
	});

	it('copy failure keeps the local backup and records copyError', async () => {
		writeFileSync(join(dir, 'not-a-dir'), 'x');
		process.env.BACKUP_COPY_DIR = join(dir, 'not-a-dir', 'nas');
		const made = await createBackup('manual');
		expect(made.copied).toBe(false);
		expect(existsSync(made.path)).toBe(true);
		const state = readState();
		expect(state.copyOk).toBe(false);
		expect(state.copyError).toBeTruthy();
		expect(state.lastSuccessName).toBe(made.name);
	});

	it('never creates a missing NAS folder: the copy fails, the backup does not', async () => {
		const copy = join(dir, 'nas');
		process.env.BACKUP_COPY_DIR = copy;
		const made = await createBackup('manual');
		expect(made.copied).toBe(false);
		expect(existsSync(copy)).toBe(false);
		expect(existsSync(made.path)).toBe(true);
		const state = readState();
		expect(state).toMatchObject({ copyOk: false, copyError: 'NAS folder not found' });
		expect(state.lastSuccessName).toBe(made.name);
		expect(state.lastFailure).toBeNull();
	});

	it('the first copy writes the sentinel; once it vanishes, copies fail as unmounted', async () => {
		const copy = join(dir, 'nas');
		mkdirSync(copy);
		process.env.BACKUP_COPY_DIR = copy;
		expect(readState().copySentinelDir).toBeNull();
		await createBackup('manual', { now: Date.UTC(2026, 10, 28, 15, 0) });
		expect(existsSync(join(copy, SENTINEL))).toBe(true);
		expect(readState().copySentinelDir).toBe(resolve(copy));

		// an unmounted share shows as an empty folder at the mount point
		rmSync(copy, { recursive: true, force: true });
		mkdirSync(copy);
		const made = await createBackup('manual', { now: Date.UTC(2026, 10, 28, 16, 0) });
		expect(made.copied).toBe(false);
		expect(existsSync(made.path)).toBe(true);
		expect(readdirSync(copy)).toEqual([]);
		const state = readState();
		expect(state.copyError).toBe('The NAS folder looks empty — is it mounted?');
		expect(state.lastSuccessName).toBe(made.name);
		expect(state.lastFailure).toBeNull();
	});

	it('pointing the copy at a different, empty folder starts over there instead of failing', async () => {
		const first = join(dir, 'nas');
		mkdirSync(first);
		process.env.BACKUP_COPY_DIR = first;
		await createBackup('manual', { now: Date.UTC(2026, 10, 28, 15, 0) });
		expect(readState().copySentinelDir).toBe(resolve(first));

		const second = join(dir, 'nas2');
		mkdirSync(second);
		process.env.BACKUP_COPY_DIR = second;
		const made = await createBackup('manual', { now: Date.UTC(2026, 10, 28, 16, 0) });
		expect(made.copied).toBe(true);
		expect(existsSync(join(second, made.name))).toBe(true);
		expect(existsSync(join(second, SENTINEL))).toBe(true);
		const state = readState();
		expect(state).toMatchObject({ copyOk: true, copyError: null });
		expect(state.copySentinelDir).toBe(resolve(second));
	});

	it('a copy of the wrong size leaves neither a zip nor a .part in the NAS folder', async () => {
		const copy = join(dir, 'nas');
		mkdirSync(copy);
		process.env.BACKUP_COPY_DIR = copy;
		copySeam.afterCopy = (part) => appendFileSync(part, 'x');
		try {
			const made = await createBackup('manual');
			expect(made.copied).toBe(false);
			expect(readState().copyError).toMatch(/^Copy is \d+ bytes, expected \d+$/);
			expect(readdirSync(copy).filter((n) => n !== SENTINEL)).toEqual([]);
			expect(existsSync(made.path)).toBe(true);
		} finally {
			copySeam.afterCopy = null;
		}
	});

	it('two backups in the same minute both survive, the second with a counter', async () => {
		const now = Date.UTC(2026, 10, 28, 15, 12);
		const copy = join(dir, 'nas');
		mkdirSync(copy);
		process.env.BACKUP_COPY_DIR = copy;
		const first = await createBackup('before-restore', { now });
		const second = await createBackup('before-restore', { now });
		const third = await createBackup('before-restore', { now });
		const base = `cottage-backup-${install()}-2026-11-28-0912-before-restore`;
		expect([first.name, second.name, third.name]).toEqual([
			`${base}.zip`,
			`${base}-2.zip`,
			`${base}-3.zip`
		]);
		for (const m of [first, second, third]) {
			expect(existsSync(m.path)).toBe(true);
			expect(existsSync(join(copy, m.name))).toBe(true);
		}
		expect(first.bytes).toBe(statSync(first.path).size);
	});

	it('a backup that fails only to save its state still succeeds', async () => {
		readState();
		// a folder where the state's temp file goes makes every state write fail
		mkdirSync(join(backupsDir(), 'state.json.tmp'));
		const made = await createBackup('manual');
		expect(existsSync(made.path)).toBe(true);
		expect(isBackupRunning()).toBe(false);
	});

	it('a second backup while one runs throws BackupBusyError', async () => {
		const first = createBackup('manual');
		expect(isBackupRunning()).toBe(true);
		await expect(createBackup('manual')).rejects.toThrow(BackupBusyError);
		await expect(createBackup('manual')).rejects.toThrow('A backup is already running');
		expect(() => createBackupSync('manual')).toThrow(BackupBusyError);
		await first;
		expect(isBackupRunning()).toBe(false);
		expect(readState().lastFailure).toBeNull();
	});

	it('prunes the 15th daily', async () => {
		const id = install();
		const folder = backupsDir();
		const old = Array.from(
			{ length: 14 },
			(_, i) => `cottage-backup-${id}-2026-10-${String(i + 1).padStart(2, '0')}-0300-daily.zip`
		);
		for (const name of old) writeFileSync(join(folder, name), 'old');
		const other = 'cottage-backup-deadbeef-2026-09-01-0300-daily.zip';
		writeFileSync(join(folder, other), 'other install');

		const made = await createBackup('daily', { now: Date.UTC(2026, 10, 28, 9, 0) });
		const left = readdirSync(folder);
		expect(left).toContain(made.name);
		expect(left).not.toContain(old[0]);
		expect(left).toContain(old[1]);
		expect(left).toContain(other);
		expect(left.filter((n) => n.startsWith(`cottage-backup-${id}-`))).toHaveLength(14);
	});

	it('failure writes lastFailure and leaves no .part file', async () => {
		const folder = backupsDir();
		writeFileSync(join(folder, '.tmp'), 'in the way');
		await expect(createBackup('manual')).rejects.toThrow();
		expect(isBackupRunning()).toBe(false);
		const state = readState();
		expect(state.lastFailure).toBeTruthy();
		expect(state.lastFailureAt).not.toBeNull();
		expect(state.lastSuccessName).toBeNull();
		expect(readdirSync(folder).filter((n) => n.endsWith('.part') || n.endsWith('.zip'))).toEqual(
			[]
		);
	});
});
