import { strFromU8, unzipSync } from 'fflate';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { KEEP, parseBackupName, type BackupKind, type BackupName } from '../../backup-rules';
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

export function readManifest(zipPath: string): Manifest | null {
	try {
		const entries = unzipSync(readFileSync(zipPath), {
			filter: (f) => f.name === 'manifest.json'
		});
		const file = entries['manifest.json'];
		return file ? parseManifest(strFromU8(file)) : null;
	} catch {
		return null;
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
	const install = readState().installId.slice(0, 8);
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
	return listed
		.filter((b) => opts.allInstalls || b.install === install)
		.sort((a, b) => {
			const ka = a.ymd + a.hm;
			const kb = b.ymd + b.hm;
			if (ka !== kb) return ka < kb ? 1 : -1;
			return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
		});
}
