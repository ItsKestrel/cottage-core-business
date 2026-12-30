import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeUpdateBackup } from '../backup/create';
import { hasPendingMigrations } from './migrations';
import * as schema from '../../core/db/schema';
import { LIST_TRIGGERS, triggersToMake } from '../../sync/tables';

/** The server's database handle: better-sqlite3, synchronous. */
export type AppDb = BetterSQLite3Database<typeof schema>;

/** Notes for connected devices; written only while one is connected. */
export function makeTriggers(sqlite: Database.Database): void {
	const existing = sqlite.prepare(LIST_TRIGGERS).all() as { name: string; sql: string }[];
	const statements = triggersToMake(existing);
	if (statements.length) sqlite.transaction(() => statements.forEach((s) => sqlite.exec(s)))();
}

export function openDb(
	file: string,
	opts?: { beforeMigrate?: (sqlite: Database.Database) => void }
): AppDb {
	const sqlite = new Database(file);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	if (opts?.beforeMigrate && hasPendingMigrations(sqlite)) {
		try {
			opts.beforeMigrate(sqlite);
		} catch {
			// the hook records its own failure; the upgrade goes on
		}
	}
	const db = drizzle(sqlite, { schema });
	try {
		migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
		makeTriggers(sqlite);
	} catch (e) {
		// an open handle would keep the file locked on Windows, blocking a restore's rollback
		sqlite.close();
		throw e;
	}
	return db;
}

export function rawClient(db: AppDb): Database.Database {
	return (db as unknown as { $client: Database.Database }).$client;
}

let instance: AppDb | undefined;
let beforeMigrateHook: ((sqlite: Database.Database) => void) | null = null;

export function setBeforeMigrate(fn: ((sqlite: Database.Database) => void) | null): void {
	beforeMigrateHook = fn;
}

export function closeDb(): void {
	if (!instance) return;
	const db = instance;
	instance = undefined;
	rawClient(db).close();
}

export function getDb(): AppDb {
	if (instance) return instance;
	const dir = process.env.DATA_DIR ?? './data';
	try {
		mkdirSync(dir, { recursive: true });
		accessSync(dir, constants.W_OK);
	} catch {
		throw new Error(`DATA_DIR ${dir} is not writable`);
	}
	instance = openDb(join(dir, 'app.db'), {
		beforeMigrate: beforeMigrateHook ?? beforeUpdateBackup
	});
	return instance;
}
