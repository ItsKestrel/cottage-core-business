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
import { join, relative, resolve, sep } from 'node:path';
import { backupFileName, filesToPrune, type BackupKind } from '../../backup-rules';
import { getDb, rawClient } from '../db';
import { appliedLastWhen, rawSettings } from '../db/migrations';
import { photosDir, receiptsDir } from '../files';
import { removeTokens } from '../sync/identity';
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

/** The file whose presence shows the NAS folder is the one backups were copied to before. */
export const SENTINEL = '.cottage-backup-folder';

/** Test seam: called with the copy's `.part` path once it is written, before its size is checked. */
export const copySeam: { afterCopy: ((part: string) => void) | null } = { afterCopy: null };

/**
 * Copy the zip to BACKUP_COPY_DIR through a `.part` file, verify its size, then rename it into
 * place; never throws. The folder itself is never created: a missing folder (an unmounted share)
 * is a copy failure, and so is a missing sentinel once one was written.
 */
function copyOut(path: string, name: string, bytes: number, install: string): string | null {
	const folder = copyDir();
	if (!folder) return null;
	const part = join(folder, `${name}.part`);
	let wrote = false;
	try {
		let isDir = false;
		try {
			isDir = statSync(folder).isDirectory();
		} catch {
			// missing
		}
		if (!isDir) throw new Error('NAS folder not found');
		const sentinel = join(folder, SENTINEL);
		const here = resolve(folder);
		const hadSentinel = readState().copySentinelDir === here;
		if (hadSentinel && !existsSync(sentinel))
			throw new Error('The NAS folder looks empty — is it mounted?');

		wrote = true;
		copyFileSync(path, part);
		copySeam.afterCopy?.(part);
		const copied = statSync(part).size;
		if (copied !== bytes) throw new Error(`Copy is ${copied} bytes, expected ${bytes}`);
		renameSync(part, join(folder, name));
		wrote = false;

		if (!existsSync(sentinel))
			writeFileSync(sentinel, 'Cottage Core Business backups are copied to this folder.\n');
		if (!hadSentinel) writeState({ copySentinelDir: here });
		prune(folder, install, name);
		return '';
	} catch (e) {
		if (wrote) {
			try {
				rmSync(part, { force: true });
			} catch {
				// left for the owner to remove; a .part is never listed as a backup
			}
		}
		return shortMessage(e);
	}
}

/** The first name free in both folders: same-minute backups get `-2`, `-3`, ... */
function freeName(install: string, now: number, timeZone: string, kind: BackupKind): string {
	const folders = [backupsDir(), copyDir()].filter((f): f is string => f !== null);
	for (let seq = 1; ; seq++) {
		const name = backupFileName(install, now, timeZone, kind, seq);
		if (!folders.some((f) => existsSync(join(f, name)))) return name;
	}
}

function warn(what: string, e: unknown): void {
	console.warn(`Backup made, but ${what} failed: ${shortMessage(e)}`);
}

/** The backup itself; the caller holds the lock. */
function run(kind: BackupKind, opts: Opts | undefined): Made {
	const now = opts?.now ?? Date.now();
	let snapshot: string | null = null;
	let part: string | null = null;
	let made: Made;
	let install: string;
	try {
		const sqlite = opts?.sqlite ?? rawClient(getDb());
		install = readState().installId.slice(0, 8);
		const { businessName, timeZone } = rawSettings(sqlite);
		const name = freeName(install, now, timeZone, kind);
		const folder = backupsDir();
		const tmp = join(folder, '.tmp');
		mkdirSync(tmp, { recursive: true });
		snapshot = join(tmp, `${name}.db`);
		part = join(tmp, `${name}.part`);
		rmSync(snapshot, { force: true });

		// VACUUM INTO is synchronous and gives a consistent snapshot, WAL included.
		sqlite.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
		removeTokens(snapshot);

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
		const bytes = statSync(part).size;
		const path = join(folder, name);
		renameSync(part, path);
		part = null;
		made = { name, path, bytes, copied: null };
	} catch (e) {
		try {
			writeState({ lastFailureAt: now, lastFailure: shortMessage(e) });
		} catch {
			// the state file is unwritable too; the error still reaches the caller
		}
		throw e;
	} finally {
		for (const f of [snapshot, part]) {
			try {
				if (f) rmSync(f, { force: true });
			} catch {
				// a leftover in .tmp is swept by the scheduler after an hour
			}
		}
	}

	// The backup is safely in place: nothing below makes it count as failed.
	const copyError = copyOut(made.path, made.name, made.bytes, install);
	made.copied = copyError === null ? null : copyError === '';
	try {
		prune(backupsDir(), install, made.name);
	} catch (e) {
		warn('removing old backups', e);
	}
	try {
		writeState({
			lastSuccessAt: now,
			lastSuccessName: made.name,
			copyOk: made.copied,
			copyError: copyError || null,
			beforeUpdateFailure: null
		});
	} catch (e) {
		warn('saving the backup state', e);
	}
	return made;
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
