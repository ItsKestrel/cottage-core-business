import type Database from 'better-sqlite3';
import { strToU8, zipSync, type Zippable } from 'fflate';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { backupFileName, filesToPrune, type BackupKind } from '../../backup-rules';
import { getDb, rawClient } from '../db';
import { appliedLastWhen, rawSettings } from '../db/migrations';
import { receiptsDir } from '../expenses/receipts';
import { photosDir } from '../photos';
import { isRestoring } from './flags';
import { backupsDir, copyDir, readState, writeState } from './state';

export type Made = { name: string; path: string; bytes: number; copied: boolean | null };

export class BackupBusyError extends Error {
	constructor() {
		super('A backup is already running');
		this.name = 'BackupBusyError';
	}
}

type Opts = { sqlite?: Database.Database; now?: number };

let running = false;

export function isBackupRunning(): boolean {
	return running;
}

/** During a restore only the before-update backup (taken by the reopen's migrations) may run. */
function acquire(kind: BackupKind): void {
	if (running || (isRestoring() && kind !== 'before-update')) throw new BackupBusyError();
	running = true;
}

/** Every file under `dir`, as forward-slash paths relative to it; none when it doesn't exist. */
function filesUnder(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((d) => d.isFile())
		.map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join('/'))
		.sort();
}

function shortMessage(e: unknown): string {
	const msg = e instanceof Error ? e.message : String(e);
	return msg.length > 200 ? `${msg.slice(0, 197)}...` : msg;
}

function prune(folder: string, install: string, justMade: string): void {
	for (const name of filesToPrune(readdirSync(folder), install, justMade)) {
		try {
			rmSync(join(folder, name), { force: true });
		} catch {
			// a file we can't remove now is retried after the next backup
		}
	}
}

/** Copy the zip to BACKUP_COPY_DIR and verify its size; never throws. */
function copyOut(path: string, name: string, bytes: number, install: string): string | null {
	const folder = copyDir();
	if (!folder) return null;
	try {
		mkdirSync(folder, { recursive: true });
		const target = join(folder, name);
		copyFileSync(path, target);
		const copied = statSync(target).size;
		if (copied !== bytes) throw new Error(`Copy is ${copied} bytes, expected ${bytes}`);
		prune(folder, install, name);
		return '';
	} catch (e) {
		return shortMessage(e);
	}
}

/** The backup itself; the caller holds the lock. */
function run(kind: BackupKind, opts: Opts | undefined): Made {
	const now = opts?.now ?? Date.now();
	let snapshot: string | null = null;
	let part: string | null = null;
	try {
		const sqlite = opts?.sqlite ?? rawClient(getDb());
		const install = readState().installId.slice(0, 8);
		const { businessName, timeZone } = rawSettings(sqlite);
		const name = backupFileName(install, now, timeZone, kind);
		const folder = backupsDir();
		const tmp = join(folder, '.tmp');
		mkdirSync(tmp, { recursive: true });
		snapshot = join(tmp, `${name}.db`);
		part = join(tmp, `${name}.part`);
		rmSync(snapshot, { force: true });

		// VACUUM INTO is synchronous and gives a consistent snapshot, WAL included.
		sqlite.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

		const receipts = filesUnder(receiptsDir());
		const photos = filesUnder(photosDir());
		const manifest = {
			format: 1,
			createdAt: new Date(now).toISOString(),
			kind,
			appMigration: appliedLastWhen(sqlite),
			businessName,
			receipts: receipts.length,
			photos: photos.length
		};
		const entries: Zippable = {
			'app.db': [readFileSync(snapshot), { level: 6 }],
			'manifest.json': [strToU8(JSON.stringify(manifest, null, '\t')), { level: 6 }]
		};
		// images are already compressed, so they are stored as they are
		for (const f of receipts)
			entries[`receipts/${f}`] = [readFileSync(join(receiptsDir(), f)), { level: 0 }];
		for (const f of photos)
			entries[`photos/${f}`] = [readFileSync(join(photosDir(), f)), { level: 0 }];

		writeFileSync(part, zipSync(entries));
		const path = join(folder, name);
		renameSync(part, path);
		part = null;
		const bytes = statSync(path).size;

		const copyError = copyOut(path, name, bytes, install);
		prune(folder, install, name);
		const copied = copyError === null ? null : copyError === '';
		writeState({
			lastSuccessAt: now,
			lastSuccessName: name,
			copyOk: copied,
			copyError: copyError || null,
			beforeUpdateFailure: null
		});
		return { name, path, bytes, copied };
	} catch (e) {
		try {
			writeState({ lastFailureAt: now, lastFailure: shortMessage(e) });
		} catch {
			// the state file is unwritable too; the error still reaches the caller
		}
		throw e;
	} finally {
		for (const f of [snapshot, part]) if (f) rmSync(f, { force: true });
	}
}

/** For callers that can't await (the before-update backup inside openDb). */
export function createBackupSync(kind: BackupKind, opts?: Opts): Made {
	acquire(kind);
	try {
		return run(kind, opts);
	} finally {
		running = false;
	}
}

export async function createBackup(kind: BackupKind, opts?: Opts): Promise<Made> {
	acquire(kind);
	try {
		// let the caller's turn finish first; the lock is already held
		await new Promise((r) => setImmediate(r));
		return run(kind, opts);
	} finally {
		running = false;
	}
}

/** Run by openDb when migrations are pending; a failure is recorded, never thrown. */
export function beforeUpdateBackup(sqlite: Database.Database): void {
	try {
		createBackupSync('before-update', { sqlite });
	} catch (e) {
		try {
			writeState({ beforeUpdateFailure: shortMessage(e) });
		} catch {
			// the state file is unwritable too; the upgrade goes on
		}
	}
}
