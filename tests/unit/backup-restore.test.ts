import Database from 'better-sqlite3';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { randomBytes } from 'node:crypto';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb, rawClient, setBeforeMigrate } from '../../src/lib/server/db';
import { appliedLastWhen, journalLastWhen } from '../../src/lib/server/db/migrations';
import { createSession } from '../../src/lib/server/auth/session';
import { createItem } from '../../src/lib/core/inventory/items';
import { createOwner } from '../../src/lib/server/users';
import {
	BackupBusyError,
	createBackup,
	createBackupSync,
	type Made
} from '../../src/lib/server/backup/create';
import { listBackups, readManifest } from '../../src/lib/server/backup/list';
import {
	isRestoring,
	restoreBackup,
	restoreSeam,
	entryTarget,
	RestoreError,
	validateBackup
} from '../../src/lib/server/backup/restore';
import { parseBackupName } from '../../src/lib/backup-rules';
import { makePending } from './helpers/make-pending';
import { backupsDir, readState } from '../../src/lib/server/backup/state';

let dir: string;
const savedEnv = { DATA_DIR: process.env.DATA_DIR, BACKUP_COPY_DIR: process.env.BACKUP_COPY_DIR };

function restoreEnv(key: keyof typeof savedEnv) {
	if (savedEnv[key] === undefined) delete process.env[key];
	else process.env[key] = savedEnv[key];
}

let ownerId: string;

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "cfa-restore-o'q-"));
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
	ownerId = (
		rawClient(getDb()).prepare('SELECT id FROM users WHERE areas LIKE \'%"admin"%\'').get() as {
			id: string;
		}
	).id;
	mkdirSync(join(dir, 'receipts'), { recursive: true });
	writeFileSync(join(dir, 'receipts', 'r1.jpg'), 'receipt-bytes');
	mkdirSync(join(dir, 'photos'), { recursive: true });
	writeFileSync(join(dir, 'photos', 'p1.webp'), 'photo-bytes');
});

afterEach(() => {
	restoreSeam.afterEntry = null;
	setBeforeMigrate(null);
	closeDb();
	restoreEnv('DATA_DIR');
	restoreEnv('BACKUP_COPY_DIR');
	rmSync(dir, { recursive: true, force: true });
});

const install = () => readState().installId.slice(0, 8);
const count = (table: string) =>
	(rawClient(getDb()).prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const addItem = async (name: string) =>
	await createItem(getDb(), { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'lb' });
const backupsOfKind = (kind: string) =>
	readdirSync(backupsDir()).filter((n) => parseBackupName(n)?.kind === kind);

/** Re-zip a backup after changing its entries; returns the new zip's path. */
function rezip(made: Made, change: (entries: Zippable) => void): string {
	const entries: Zippable = unzipSync(readFileSync(made.path));
	change(entries);
	const path = join(dir, 'edited.zip');
	writeFileSync(path, zipSync(entries));
	return path;
}

/** The offset of an entry's central directory record. */
function centralEntry(buf: Buffer, name: string): number {
	for (let p = buf.indexOf('PK\x01\x02'); p >= 0; p = buf.indexOf('PK\x01\x02', p + 4)) {
		const len = buf.readUInt16LE(p + 28);
		if (buf.toString('utf8', p + 46, p + 46 + len) === name) return p;
	}
	throw new Error(`no ${name}`);
}

/** Every occurrence of `from` replaced by `to` (the same length). */
function replaceAll(buf: Buffer, from: string, to: string): Buffer {
	for (let p = buf.indexOf(from); p >= 0; p = buf.indexOf(from, p + 1)) buf.write(to, p);
	return buf;
}

/** Change the backup's app.db with raw SQL. */
function editDb(entries: Zippable, sql: (raw: Database.Database) => void): void {
	const file = join(dir, 'edit.db');
	writeFileSync(file, entries['app.db'] as Uint8Array);
	const raw = new Database(file);
	sql(raw);
	raw.close();
	entries['app.db'] = readFileSync(file);
	rmSync(file, { force: true });
}

describe('restoreBackup', () => {
	it('round-trips rows, receipts and photos', async () => {
		const items = count('items');
		const made = await createBackup('manual');
		await addItem('Flour');
		rmSync(join(dir, 'receipts', 'r1.jpg'));
		writeFileSync(join(dir, 'photos', 'p2.webp'), 'new photo');

		const manifest = await restoreBackup(made.path, { freshInstall: false });
		expect(manifest).toMatchObject({ format: 1, kind: 'manual', businessName: 'Crumb & Co' });
		expect(count('items')).toBe(items);
		expect(readFileSync(join(dir, 'receipts', 'r1.jpg'), 'utf8')).toBe('receipt-bytes');
		expect(readFileSync(join(dir, 'photos', 'p1.webp'), 'utf8')).toBe('photo-bytes');
		expect(existsSync(join(dir, 'photos', 'p2.webp'))).toBe(false);
		expect(existsSync(join(backupsDir(), '.previous'))).toBe(false);
	});

	it('clears every session', async () => {
		createSession(getDb(), ownerId, { userAgent: 'test', now: Date.now() });
		const made = await createBackup('manual');
		createSession(getDb(), ownerId, { userAgent: 'test', now: Date.now() });
		await restoreBackup(made.path, { freshInstall: false });
		expect(count('sessions')).toBe(0);
	});

	it('keeps the install ID', async () => {
		const id = readState().installId;
		const made = await createBackup('manual');
		await restoreBackup(made.path, { freshInstall: false });
		expect(readState().installId).toBe(id);
	});

	it('takes a before-restore backup first', async () => {
		const made = await createBackup('manual');
		await addItem('Flour');
		await restoreBackup(made.path, { freshInstall: false });
		const [saved] = backupsOfKind('before-restore');
		expect(saved).toBeTruthy();
		const snap = join(dir, 'check.db');
		writeFileSync(snap, unzipSync(readFileSync(join(backupsDir(), saved)))['app.db']);
		const raw = new Database(snap, { readonly: true });
		const row = raw.prepare("SELECT name FROM items WHERE name = 'Flour'").get();
		raw.close();
		expect(row).toBeTruthy();
	});

	it('fresh install restore skips the before-restore backup', async () => {
		const made = await createBackup('manual');
		await restoreBackup(made.path, { freshInstall: true });
		expect(backupsOfKind('before-restore')).toEqual([]);
	});

	it('refuses a zip with ../ entry', async () => {
		const made = await createBackup('manual');
		await addItem('Flour');
		const items = count('items');
		const path = rezip(made, (e) => {
			e['../evil.txt'] = strToU8('evil');
		});
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(RestoreError);
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(
			'This file is not a valid backup: it contains an unsafe path (../evil.txt).'
		);
		expect(existsSync(join(dir, '..', 'evil.txt'))).toBe(false);
		expect(count('items')).toBe(items);
		expect(backupsOfKind('before-restore')).toEqual([]);
	});

	it('refuses a backup from a newer app', async () => {
		const made = await createBackup('manual');
		const path = rezip(made, (e) =>
			editDb(e, (raw) =>
				raw
					.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)')
					.run('future', journalLastWhen() + 1)
			)
		);
		expect(() => validateBackup(path)).toThrow(
			'This backup is from a newer version of the app. Update the app first.'
		);
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(
			'This backup is from a newer version of the app. Update the app first.'
		);
	});

	it('refuses a corrupt app.db', async () => {
		const made = await createBackup('manual');
		const items = count('items');
		const path = rezip(made, (e) => {
			e['app.db'] = new Uint8Array(randomBytes(8192));
		});
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(
			/not a valid backup/
		);
		expect(count('items')).toBe(items);
		expect(readdirSync(join(backupsDir(), '.tmp'))).toEqual([]);
	});

	it('refuses a file that is not a zip, or has no manifest', async () => {
		const junk = join(dir, 'junk.zip');
		writeFileSync(junk, 'not a zip');
		expect(() => validateBackup(junk)).toThrow(/not a valid backup/);
		const made = await createBackup('manual');
		const path = rezip(made, (e) => {
			delete e['manifest.json'];
		});
		expect(() => validateBackup(path)).toThrow(/not a valid backup/);
	});

	it('rolls back when unpack fails', async () => {
		const made = await createBackup('manual');
		await addItem('Flour');
		writeFileSync(join(dir, 'receipts', 'r2.jpg'), 'second receipt');
		const items = count('items');
		restoreSeam.afterEntry = (path) => {
			if (path.startsWith('receipts/')) throw new Error('disk full');
		};
		await expect(restoreBackup(made.path, { freshInstall: false })).rejects.toThrow(
			'Restore failed, nothing was changed: disk full'
		);
		expect(isRestoring()).toBe(false);
		expect(count('items')).toBe(items);
		expect(readFileSync(join(dir, 'receipts', 'r2.jpg'), 'utf8')).toBe('second receipt');
		expect(readFileSync(join(dir, 'receipts', 'r1.jpg'), 'utf8')).toBe('receipt-bytes');
		expect(readFileSync(join(dir, 'photos', 'p1.webp'), 'utf8')).toBe('photo-bytes');
		expect(existsSync(join(backupsDir(), '.previous'))).toBe(false);
		await addItem('Sugar');
		expect(count('items')).toBe(items + 1);
	});

	it('isRestoring is true only during restore', async () => {
		const made = await createBackup('manual');
		const seen: boolean[] = [];
		restoreSeam.afterEntry = () => {
			seen.push(isRestoring());
		};
		expect(isRestoring()).toBe(false);
		const done = restoreBackup(made.path, { freshInstall: false });
		await done;
		expect(seen.length).toBeGreaterThan(0);
		expect(seen.every(Boolean)).toBe(true);
		expect(isRestoring()).toBe(false);
	});

	it('a scheduler backup during a restore throws BackupBusyError', async () => {
		const made = await createBackup('manual');
		let scheduled: Promise<unknown> | null = null;
		let syncError: unknown = null;
		restoreSeam.afterEntry = () => {
			if (scheduled) return;
			scheduled = createBackup('daily');
			scheduled.catch(() => {});
			try {
				createBackupSync('manual');
			} catch (e) {
				syncError = e;
			}
		};
		await restoreBackup(made.path, { freshInstall: false });
		await expect(scheduled).rejects.toThrow(BackupBusyError);
		expect(syncError).toBeInstanceOf(BackupBusyError);
		expect(backupsOfKind('daily')).toEqual([]);
	});

	it('restoring an older-schema backup takes a before-update backup', async () => {
		const made = await createBackup('manual');
		// undo the newest migration so it runs again
		const path = rezip(made, (e) => editDb(e, makePending));
		setBeforeMigrate((sqlite) => createBackupSync('before-update', { sqlite }));
		await restoreBackup(path, { freshInstall: false });
		expect(backupsOfKind('before-update')).toHaveLength(1);
		expect(appliedLastWhen(rawClient(getDb()))).toBe(journalLastWhen());
	});

	it('copies a NAS-only backup into the volume first', async () => {
		const nas = join(dir, 'nas');
		mkdirSync(nas);
		process.env.BACKUP_COPY_DIR = nas;
		const made = await createBackup('manual');
		rmSync(made.path);
		await restoreBackup(join(nas, made.name), { freshInstall: false });
		expect(existsSync(made.path)).toBe(true);
	});

	it('refuses a zip that lists an entry twice', async () => {
		const made = await createBackup('manual');
		const path = rezip(made, (e) => {
			e['receipts/a.jpg'] = [strToU8('first'), { level: 0 }];
			e['receipts/b.jpg'] = [strToU8('other'), { level: 0 }];
		});
		// rename b.jpg to a.jpg everywhere it is named (local header and central directory)
		writeFileSync(path, replaceAll(readFileSync(path), 'receipts/b.jpg', 'receipts/a.jpg'));
		expect(() => validateBackup(path)).toThrow(
			'This file is not a valid backup: it lists receipts/a.jpg twice.'
		);
	});

	it('refuses a zip that says it unpacks to more than 2 GB', async () => {
		const made = await createBackup('manual');
		const path = rezip(made, (e) => {
			e['receipts/big.jpg'] = [strToU8('small'), { level: 0 }];
		});
		// forge the uncompressed size the central directory declares (just over 2 GB)
		const buf = readFileSync(path);
		buf.writeUInt32LE(2 ** 31 + 1, centralEntry(buf, 'receipts/big.jpg') + 24);
		writeFileSync(path, buf);
		const items = count('items');
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(
			'This file is not a valid backup: it unpacks to more than 2 GB.'
		);
		expect(count('items')).toBe(items);
		expect(backupsOfKind('before-restore')).toEqual([]);
	});

	it('rolls back when the restored database fails to migrate on reopen', async () => {
		const made = await createBackup('manual');
		await addItem('Flour');
		writeFileSync(join(dir, 'receipts', 'r2.jpg'), 'second receipt');
		writeFileSync(join(dir, 'photos', 'p2.webp'), 'second photo');
		const items = count('items');
		// forget the newest migration without undoing it: running it again on reopen fails
		// (it adds a column or table that is already there)
		const path = rezip(made, (e) =>
			editDb(e, (raw) =>
				raw.exec(
					'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT MAX(created_at) FROM __drizzle_migrations)'
				)
			)
		);
		setBeforeMigrate(() => {});
		await expect(restoreBackup(path, { freshInstall: false })).rejects.toThrow(
			/^Restore failed, nothing was changed: Failed to run the query/
		);
		expect(isRestoring()).toBe(false);
		expect(existsSync(join(backupsDir(), '.previous'))).toBe(false);
		expect(count('items')).toBe(items);
		expect(appliedLastWhen(rawClient(getDb()))).toBe(journalLastWhen());
		expect(readFileSync(join(dir, 'receipts', 'r2.jpg'), 'utf8')).toBe('second receipt');
		expect(readFileSync(join(dir, 'receipts', 'r1.jpg'), 'utf8')).toBe('receipt-bytes');
		expect(readFileSync(join(dir, 'photos', 'p2.webp'), 'utf8')).toBe('second photo');
		await addItem('Sugar');
		expect(count('items')).toBe(items + 1);
	});

	it('a second restore while one is starting is told a restore is running', async () => {
		const made = await createBackup('manual');
		const first = restoreBackup(made.path, { freshInstall: false });
		// the first is taking its before-restore backup
		await expect(restoreBackup(made.path, { freshInstall: false })).rejects.toThrow(
			new RestoreError('Restoring a backup, try again in a moment')
		);
		await first;
		expect(backupsOfKind('before-restore')).toHaveLength(1);
		// once it ends, another restore may run
		await restoreBackup(made.path, { freshInstall: false });
		expect(backupsOfKind('before-restore')).toHaveLength(2);
	});

	it('two restores in the same minute keep both before-restore backups', async () => {
		const made = await createBackup('manual', { now: Date.UTC(2026, 10, 28, 15, 0) });
		await restoreBackup(made.path, { freshInstall: false });
		await restoreBackup(made.path, { freshInstall: false });
		const kept = backupsOfKind('before-restore').map((n) => parseBackupName(n)!);
		expect(kept).toHaveLength(2);
		// (unless the clock just crossed a minute) the second got a counter instead of replacing
		if (kept[0].ymd + kept[0].hm === kept[1].ymd + kept[1].hm)
			expect(kept.map((b) => b.seq).sort()).toEqual([1, 2]);
	});
});

describe('entryTarget', () => {
	it('keeps every unpacked file inside the data folder', () => {
		expect(entryTarget(dir, 'receipts/a/b.jpg')).toBe(join(dir, 'receipts', 'a', 'b.jpg'));
		for (const bad of ['../x', 'receipts/../../x', 'receipts/./x', '/etc/x', 'receipts/x.'])
			expect(() => entryTarget(dir, bad), bad).toThrow(/Unsafe path/);
	});
});

describe('listBackups', () => {
	it("merges local and NAS copies as 'both' and filters by install", async () => {
		const id = install();
		const nas = join(dir, 'nas');
		mkdirSync(nas);
		process.env.BACKUP_COPY_DIR = nas;
		const both = await createBackup('manual', { now: Date.UTC(2026, 10, 20, 15, 0) });
		const nasOnly = `cottage-backup-${id}-2026-11-25-0300-daily.zip`;
		copyFileSync(both.path, join(nas, nasOnly));
		delete process.env.BACKUP_COPY_DIR;
		const local = await createBackup('manual', { now: Date.UTC(2026, 10, 22, 15, 0) });
		process.env.BACKUP_COPY_DIR = nas;
		const other = 'cottage-backup-deadbeef-2026-11-27-0300-daily.zip';
		writeFileSync(join(nas, other), 'other install');
		writeFileSync(join(nas, 'holiday.zip'), 'not ours');

		const mine = listBackups({ allInstalls: false });
		expect(mine.map((b) => [b.name, b.where])).toEqual([
			[nasOnly, 'nas'],
			[local.name, 'local'],
			[both.name, 'both']
		]);
		expect(mine[0].path).toBe(join(nas, nasOnly));
		expect(mine[2].path).toBe(both.path);
		expect(mine[2].bytes).toBe(both.bytes);
		expect(mine[1]).toMatchObject({ install: id, kind: 'manual', ymd: '2026-11-22' });

		const all = listBackups({ allInstalls: true });
		expect(all.map((b) => b.name)).toEqual([other, nasOnly, local.name, both.name]);
	});

	it('lists nothing when there are no backups', () => {
		expect(listBackups({ allInstalls: true })).toEqual([]);
	});
});

describe('readManifest', () => {
	it('reads the manifest, or null for a file that is not a backup', async () => {
		const made = await createBackup('manual');
		const manifest = readManifest(made.path);
		expect(manifest).toMatchObject({
			format: 1,
			kind: 'manual',
			businessName: 'Crumb & Co',
			receipts: 1,
			photos: 1
		});
		expect(manifest).toEqual(
			JSON.parse(strFromU8(unzipSync(readFileSync(made.path))['manifest.json']))
		);
		const junk = join(dir, 'junk.zip');
		writeFileSync(junk, 'nope');
		expect(readManifest(junk)).toBeNull();
	});
});
