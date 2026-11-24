import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as schema from './schema';

export type AppDb = BetterSQLite3Database<typeof schema>;

export function openDb(file: string): AppDb {
	const sqlite = new Database(file);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	const db = drizzle(sqlite, { schema });
	migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
	return db;
}

let instance: AppDb | undefined;

export function getDb(): AppDb {
	if (instance) return instance;
	const dir = process.env.DATA_DIR ?? './data';
	try {
		mkdirSync(dir, { recursive: true });
		accessSync(dir, constants.W_OK);
	} catch {
		throw new Error(`DATA_DIR ${dir} is not writable`);
	}
	instance = openDb(join(dir, 'app.db'));
	return instance;
}
