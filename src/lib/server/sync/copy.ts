// A whole copy of the records for a device that starts with them, or has fallen too far behind.
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CoreDb } from '../../core/db/types';
import { NOT_SYNCED } from '../../sync/tables';
import { lastChange } from '../../sync/receive';
import { rawClient } from '../db';

const quoted = (path: string) => `'${path.replace(/'/g, "''")}'`;

/**
 * The records as a database file, and the number of the last change in it. People are in it by
 * name only: nothing to sign in with, and nothing syncing keeps for itself. The caller holds
 * runExclusive.
 */
export async function copyForDevice(db: CoreDb): Promise<{ bytes: Buffer; number: number }> {
	const number = await lastChange(db);
	const folder = join(process.env.DATA_DIR ?? './data', 'sync-uploads');
	mkdirSync(folder, { recursive: true });
	const base = join(folder, `copy-${randomUUID()}`);
	const [whole, clean] = [`${base}.whole`, `${base}.clean`];
	try {
		rawClient(db as Parameters<typeof rawClient>[0]).exec(`VACUUM INTO ${quoted(whole)}`);
		const copy = new Database(whole);
		try {
			copy.pragma('foreign_keys = OFF');
			for (const name of NOT_SYNCED)
				if (name !== 'users' && name !== 'sync_state') copy.exec(`DELETE FROM "${name}"`);
			copy.exec(`UPDATE users SET username = id, password_hash = '', pin_hash = NULL, areas = '[]',
				created_at = 0, disabled_at = CASE WHEN disabled_at IS NULL THEN NULL ELSE 1 END;
				UPDATE sync_state SET recording = 0;`);
			// Copied again, so what was removed isn't left in the file's unused parts.
			copy.exec(`VACUUM INTO ${quoted(clean)}`);
		} finally {
			copy.close();
		}
		return { bytes: readFileSync(clean), number };
	} finally {
		for (const path of [whole, `${whole}-wal`, `${whole}-shm`, clean])
			rmSync(path, { force: true });
	}
}
