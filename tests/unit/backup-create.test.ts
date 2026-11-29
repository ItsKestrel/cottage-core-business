import Database from 'better-sqlite3';
import { unzipSync, strFromU8 } from 'fflate';
import {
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
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import {
	BackupBusyError,
	createBackup,
	createBackupSync,
	isBackupRunning
} from '../../src/lib/server/backup/create';
import { backupsDir, readState, writeState } from '../../src/lib/server/backup/state';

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
		const owner = snap.prepare("SELECT username FROM users WHERE role = 'owner'").get() as {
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
