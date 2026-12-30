import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { drizzle as drizzleProxy } from 'drizzle-orm/sqlite-proxy';
import { resolve } from 'node:path';
import type { CoreDb } from '../../../src/lib/core/db/types';
import { makeTriggers } from '../../../src/lib/server/db';
import * as schema from '../../../src/lib/core/db/schema';

// An in-memory, fully migrated database. With CORE_DRIVER=proxy the handle is asynchronous (like
// an asynchronous driver), and each call yields to the event loop, so a missing `await` shows up as a
// Promise where rows were expected.
export async function openTestDb(copy?: Buffer): Promise<CoreDb> {
	const sqlite = copy ? new Database(copy) : new Database(':memory:');
	sqlite.pragma('foreign_keys = ON');
	const syncDb = drizzle(sqlite, { schema });
	migrate(syncDb, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
	makeTriggers(sqlite);
	if (process.env.CORE_DRIVER !== 'proxy') return syncDb;
	const db = drizzleProxy(
		async (query, params, method) => {
			const stmt = sqlite.prepare(query);
			let rows: unknown[] | unknown;
			if (method === 'run') {
				stmt.run(...params);
				rows = [];
			} else if (method === 'get') {
				rows = stmt.raw().get(...params);
			} else {
				rows = stmt.raw().all(...params);
			}
			await new Promise((r) => setImmediate(r));
			return { rows: rows as unknown[] };
		},
		{ schema }
	);
	// Tests that read the tables directly use the same connection either way.
	return Object.assign(db, { $client: sqlite });
}

export const clientOf = (db: CoreDb) => (db as unknown as { $client: Database.Database }).$client;

/** Another database with the same records. */
export async function copyTestDb(db: CoreDb): Promise<CoreDb> {
	const bytes = clientOf(db).serialize();
	// A file's database says it has a write-ahead log, which one in memory can't have.
	bytes[18] = bytes[19] = 1;
	return await openTestDb(bytes);
}
