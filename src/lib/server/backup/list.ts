import { inflateSync, strFromU8 } from 'fflate';
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
	KEEP,
	newestFirst,
	parseBackupName,
	type BackupKind,
	type BackupName
} from '../../backup-rules';
import { backupsDir, copyDir, readState } from './state';

export type Manifest = {
	format: number;
	createdAt: string;
	kind: BackupKind;
	appMigration: number | null;
	businessName: string;
	receipts: number;
	photos: number;
};

export type ListedBackup = BackupName & {
	where: 'local' | 'nas' | 'both';
	path: string;
	bytes: number;
};

/** The manifest's fields, or null when it isn't a format-1 manifest. */
export function parseManifest(json: string): Manifest | null {
	let m: Record<string, unknown>;
	try {
		m = JSON.parse(json) as Record<string, unknown>;
	} catch {
		return null;
	}
	if (!m || typeof m !== 'object' || m.format !== 1) return null;
	if (typeof m.createdAt !== 'string' || typeof m.kind !== 'string' || !Object.hasOwn(KEEP, m.kind))
		return null;
	const count = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : 0);
	return {
		format: 1,
		createdAt: m.createdAt,
		kind: m.kind as BackupKind,
		appMigration: typeof m.appMigration === 'number' ? m.appMigration : null,
		businessName: typeof m.businessName === 'string' ? m.businessName : '',
		receipts: count(m.receipts),
		photos: count(m.photos)
	};
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const MANIFEST_MAX = 1024 * 1024;

function readAt(fd: number, position: number, length: number): Buffer {
	const buf = Buffer.alloc(length);
	const got = readSync(fd, buf, 0, length, position);
	if (got !== length) throw new Error('short read');
	return buf;
}

/**
 * The bytes of `manifest.json`, read from the zip's end record, central directory and that one
 * entry; the rest of the zip (the database, receipts and photos) is never read.
 */
function manifestBytes(fd: number, size: number): Uint8Array | null {
	// the end record is the last 22 bytes, plus a comment of up to 64 KB
	const tailLen = Math.min(size, 22 + 0xffff);
	const tail = readAt(fd, size - tailLen, tailLen);
	let eocd = -1;
	for (let i = tailLen - 22; i >= 0; i--) {
		if (tail.readUInt32LE(i) === EOCD_SIG) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) return null;
	const cenSize = tail.readUInt32LE(eocd + 12);
	const cenOffset = tail.readUInt32LE(eocd + 16);
	if (cenOffset + cenSize > size) return null;
	const cen = readAt(fd, cenOffset, cenSize);
	for (let p = 0; p + 46 <= cen.length;) {
		if (cen.readUInt32LE(p) !== CEN_SIG) return null;
		const method = cen.readUInt16LE(p + 10);
		const compressed = cen.readUInt32LE(p + 20);
		const nameLen = cen.readUInt16LE(p + 28);
		const extraLen = cen.readUInt16LE(p + 30);
		const commentLen = cen.readUInt16LE(p + 32);
		const local = cen.readUInt32LE(p + 42);
		const name = cen.toString('utf8', p + 46, p + 46 + nameLen);
		p += 46 + nameLen + extraLen + commentLen;
		if (name !== 'manifest.json') continue;
		if (compressed > MANIFEST_MAX) return null;
		const head = readAt(fd, local, 30);
		if (head.readUInt32LE(0) !== LOC_SIG) return null;
		const start = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
		const data = readAt(fd, start, compressed);
		if (method === 0) return data;
		if (method === 8) return inflateSync(data);
		return null;
	}
	return null;
}

// Manifests already read, by path; reused while the file's size and modified time are unchanged.
const manifestCache = new Map<
	string,
	{ size: number; mtimeMs: number; manifest: Manifest | null }
>();
const CACHE_MAX = 500;

export function readManifest(zipPath: string): Manifest | null {
	let fd: number | null = null;
	try {
		const st = statSync(zipPath);
		const hit = manifestCache.get(zipPath);
		if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.manifest;
		fd = openSync(zipPath, 'r');
		const bytes = manifestBytes(fd, st.size);
		const manifest = bytes ? parseManifest(strFromU8(bytes)) : null;
		if (manifestCache.size >= CACHE_MAX) manifestCache.clear();
		manifestCache.set(zipPath, { size: st.size, mtimeMs: st.mtimeMs, manifest });
		return manifest;
	} catch {
		return null;
	} finally {
		if (fd !== null) closeSync(fd);
	}
}

/** Backup zips in a folder, by name; none when the folder is missing. */
function scan(folder: string): Map<string, { b: BackupName; path: string; bytes: number }> {
	const found = new Map<string, { b: BackupName; path: string; bytes: number }>();
	let names: string[];
	try {
		names = readdirSync(folder);
	} catch {
		return found;
	}
	for (const name of names) {
		const b = parseBackupName(name);
		if (!b) continue;
		try {
			const st = statSync(join(folder, name));
			if (st.isFile()) found.set(name, { b, path: join(folder, name), bytes: st.size });
		} catch {
			// removed while listing
		}
	}
	return found;
}

/** Newest first; a backup in both folders is listed once, with the local path. */
export function listBackups(opts: { allInstalls: boolean }): ListedBackup[] {
	// all installs needs no install ID, so an unreadable state file doesn't block the list
	const install = opts.allInstalls ? null : readState().installId.slice(0, 8);
	const local = scan(backupsDir());
	const nasDir = copyDir();
	const nas = nasDir ? scan(nasDir) : new Map();

	const listed: ListedBackup[] = [];
	for (const [name, f] of local) {
		listed.push({ ...f.b, where: nas.has(name) ? 'both' : 'local', path: f.path, bytes: f.bytes });
	}
	for (const [name, f] of nas) {
		if (!local.has(name)) listed.push({ ...f.b, where: 'nas', path: f.path, bytes: f.bytes });
	}
	return listed.filter((b) => opts.allInstalls || b.install === install).sort(newestFirst);
}
