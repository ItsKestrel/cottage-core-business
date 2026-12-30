import Database from 'better-sqlite3';
import { strFromU8, unzipSync } from 'fflate';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { isSafeEntryPath, parseBackupName } from '../../backup-rules';
import { closeDb, getDb, rawClient } from '../db';
import { appliedLastWhen, isNewerThanApp } from '../db/migrations';
import { photosDir, receiptsDir } from '../files';
import { renewIdentity } from '../sync/identity';
import { createBackup, isBackupRunning } from './create';
import { isRestoring, setRestoring } from './flags';
import { parseManifest, type Manifest } from './list';
import { backupsDir, copyDir } from './state';

export { isRestoring };

/** Its message is shown to the owner as it is. */
export class RestoreError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RestoreError';
	}
}

/** Test seam: called after each unpacked file; throwing makes the unpack fail. */
export const restoreSeam: { afterEntry: ((path: string) => void) | null } = { afterEntry: null };

const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const BATCH_BYTES = 64 * 1024 * 1024;
const NEWER = 'This backup is from a newer version of the app. Update the app first.';
const RESTORING = 'Restoring a backup, try again in a moment';

const invalid = (reason: string) => new RestoreError(`This file is not a valid backup: ${reason}.`);

function shortMessage(e: unknown): string {
	const msg = e instanceof Error ? e.message : String(e);
	return msg.length > 200 ? `${msg.slice(0, 197)}...` : msg;
}

/**
 * Changes the restored records before anyone sees them; `previous` is the database they replace.
 * If it throws, everything is put back.
 */
export type Prepare = (sqlite: Database.Database, previous: string) => void;

type Entry = { name: string; bytes: number; dir: boolean };
type Checked = { manifest: Manifest; data: Uint8Array; entries: Entry[] };

function isSafeDirEntry(name: string): boolean {
	const path = name.slice(0, -1);
	return path === 'receipts' || path === 'photos' || (path.includes('/') && isSafeEntryPath(path));
}

/** Check app.db opens, is intact, holds app data and isn't from a newer app. */
function checkDb(bytes: Uint8Array): void {
	const tmp = join(backupsDir(), '.tmp');
	mkdirSync(tmp, { recursive: true });
	const file = join(tmp, `validate-${randomUUID()}.db`);
	let sqlite: Database.Database | null = null;
	try {
		writeFileSync(file, bytes);
		try {
			sqlite = new Database(file, { readonly: true, fileMustExist: true });
			if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('damaged');
		} catch {
			throw invalid('its app.db is damaged');
		}
		if (appliedLastWhen(sqlite) === null) throw invalid('its app.db holds no app data');
		if (isNewerThanApp(sqlite)) throw new RestoreError(NEWER);
	} finally {
		sqlite?.close();
		for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`])
			rmSync(f, { force: true });
	}
}

function inspect(zipPath: string): Checked {
	let data: Uint8Array;
	try {
		data = readFileSync(zipPath);
	} catch {
		throw invalid("it couldn't be read");
	}
	const entries: Entry[] = [];
	try {
		// reads the central directory only; nothing is inflated
		unzipSync(data, {
			filter: (f) => {
				const dir = f.name.endsWith('/');
				entries.push({ name: f.name, bytes: Math.max(f.size, f.originalSize), dir });
				return false;
			}
		});
	} catch {
		throw invalid("it isn't a zip file");
	}

	const seen = new Set<string>();
	let total = 0;
	for (const e of entries) {
		const safe = e.dir ? isSafeDirEntry(e.name) && e.bytes === 0 : isSafeEntryPath(e.name);
		if (!safe) throw invalid(`it contains an unsafe path (${e.name.slice(0, 100)})`);
		if (seen.has(e.name)) throw invalid(`it lists ${e.name.slice(0, 100)} twice`);
		seen.add(e.name);
		total += e.bytes;
	}
	if (total > MAX_BYTES) throw invalid('it unpacks to more than 2 GB');
	if (!seen.has('manifest.json')) throw invalid('it has no manifest.json');
	if (!seen.has('app.db')) throw invalid('it has no app.db');

	let meta: Record<string, Uint8Array>;
	try {
		meta = unzipSync(data, { filter: (f) => f.name === 'app.db' || f.name === 'manifest.json' });
	} catch {
		throw invalid('it is damaged');
	}
	const manifest = parseManifest(strFromU8(meta['manifest.json']));
	if (!manifest) throw invalid('its manifest.json is unreadable or not format 1');
	checkDb(meta['app.db']);
	return { manifest, data, entries };
}

export function validateBackup(zipPath: string): Manifest {
	return inspect(zipPath).manifest;
}

/** A backup only in the NAS folder is first saved into the volume, from the bytes just checked. */
function keepInVolume(zipPath: string, data: Uint8Array): void {
	const nas = copyDir();
	const name = basename(zipPath);
	if (!nas || resolve(dirname(zipPath)) !== resolve(nas) || !parseBackupName(name)) return;
	const local = join(backupsDir(), name);
	if (existsSync(local)) return;
	const part = join(backupsDir(), '.tmp', `${name}.part`);
	try {
		mkdirSync(dirname(part), { recursive: true });
		writeFileSync(part, data);
		renameSync(part, local);
	} catch (e) {
		rmSync(part, { force: true });
		throw new RestoreError(
			`Couldn't copy the backup from the NAS, so nothing was changed: ${shortMessage(e)}`
		);
	}
}

/** The files a restore replaces, as [where they live, name inside .previous]. */
function swappedPaths(): [string, string][] {
	const db = join(process.env.DATA_DIR ?? './data', 'app.db');
	return [
		[db, 'app.db'],
		[`${db}-wal`, 'app.db-wal'],
		[`${db}-shm`, 'app.db-shm'],
		[receiptsDir(), 'receipts'],
		[photosDir(), 'photos']
	];
}

/** Where an entry is unpacked to; throws unless that stays inside the data folder. */
export function entryTarget(dataDir: string, name: string): string {
	if (!isSafeEntryPath(name)) throw new Error(`Unsafe path ${name}`);
	const root = resolve(dataDir);
	const target = resolve(root, ...name.split('/'));
	if (!target.startsWith(root + sep)) throw new Error(`Unsafe path ${name}`);
	return target;
}

function unpack(c: Checked): void {
	const dataDir = process.env.DATA_DIR ?? './data';
	const files = c.entries.filter((e) => !e.dir && e.name !== 'manifest.json');
	// inflate a batch at a time so a large backup isn't held in memory twice over
	let i = 0;
	while (i < files.length) {
		const batch = new Set<string>();
		let bytes = 0;
		while (i < files.length && (batch.size === 0 || bytes + files[i].bytes <= BATCH_BYTES)) {
			batch.add(files[i].name);
			bytes += files[i].bytes;
			i++;
		}
		const out = unzipSync(c.data, { filter: (f) => batch.has(f.name) });
		for (const name of batch) {
			const target = entryTarget(dataDir, name);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, out[name]);
			restoreSeam.afterEntry?.(name);
		}
	}
}

/** Put the moved files back and reopen; throws when the files couldn't all be put back. */
function rollBack(previous: string, moved: [string, string][], kept: Set<string>): void {
	closeDb();
	// remove what the unpack wrote, never a current file that was not moved aside
	for (const [path] of swappedPaths())
		if (!kept.has(path)) rmSync(path, { recursive: true, force: true });
	for (const [path, name] of moved) renameSync(join(previous, name), path);
	rmSync(previous, { recursive: true, force: true });
	try {
		getDb();
	} catch {
		// the next request tries again
	}
}

function swap(c: Checked, prepare?: Prepare): void {
	const previous = join(backupsDir(), '.previous');
	if (existsSync(previous)) {
		// left by a restore that was cut short; it may be the only copy of that data
		try {
			renameSync(previous, `${previous}-${Date.now()}`);
		} catch (e) {
			throw new RestoreError(`Restore failed, nothing was changed: ${shortMessage(e)}`);
		}
	}
	closeDb();
	const moved: [string, string][] = [];
	// current files still in place; emptied as they are moved aside
	const kept = new Set(
		swappedPaths()
			.map(([path]) => path)
			.filter((p) => existsSync(p))
	);
	try {
		mkdirSync(previous, { recursive: true });
		for (const [path, name] of swappedPaths()) {
			if (!kept.has(path)) continue;
			renameSync(path, join(previous, name));
			moved.push([path, name]);
			kept.delete(path);
		}
		unpack(c);
		const sqlite = rawClient(getDb());
		sqlite.exec('DELETE FROM sessions');
		renewIdentity(sqlite);
		prepare?.(sqlite, join(previous, 'app.db'));
	} catch (e) {
		const reason = shortMessage(e);
		try {
			rollBack(previous, moved, kept);
		} catch (undo) {
			throw new RestoreError(
				`Restore failed (${reason}), and the current data couldn't be put back automatically: ${shortMessage(undo)}. It is kept in ${previous}.`
			);
		}
		throw new RestoreError(`Restore failed, nothing was changed: ${reason}`);
	}
	try {
		rmSync(previous, { recursive: true, force: true });
	} catch {
		// the restore worked; a leftover is set aside by the next restore
	}
}

// True from the moment a restore starts (before validation and its before-restore backup) until
// it ends, so a second restore is told one is running rather than that a backup is.
let starting = false;

export type RestoreOptions = {
	freshInstall: boolean;
	prepare?: Prepare;
};

export async function restoreBackup(zipPath: string, opts: RestoreOptions): Promise<Manifest> {
	if (isRestoring() || starting) throw new RestoreError(RESTORING);
	starting = true;
	try {
		return await runRestore(zipPath, opts);
	} finally {
		starting = false;
	}
}

async function runRestore(zipPath: string, opts: RestoreOptions): Promise<Manifest> {
	const checked = inspect(zipPath);
	keepInVolume(zipPath, checked.data);
	if (!opts.freshInstall) {
		try {
			await createBackup('before-restore');
		} catch (e) {
			throw new RestoreError(
				`Couldn't back up the current data, so nothing was changed: ${shortMessage(e)}`
			);
		}
	}
	// the before-restore backup has released its lock; none may hold the database now
	if (isRestoring()) throw new RestoreError(RESTORING);
	if (isBackupRunning()) throw new RestoreError('A backup is already running');
	setRestoring(true);
	try {
		swap(checked, opts.prepare);
	} finally {
		setRestoring(false);
	}
	return checked.manifest;
}
