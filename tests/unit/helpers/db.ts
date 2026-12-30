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
export async function openTestDb(): Promise<CoreDb> {
	const sqlite = new Database(':memory:');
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
