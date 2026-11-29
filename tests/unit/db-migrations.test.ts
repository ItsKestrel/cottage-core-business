import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb, openDb, rawClient } from '../../src/lib/server/db';
import {
	appliedLastWhen,
	hasPendingMigrations,
	isNewDatabase,
	isNewerThanApp,
	journalLastWhen,
	rawSettings
} from '../../src/lib/server/db/migrations';

let dir: string;
let file: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'cfa-mig-'));
	file = join(dir, 'app.db');
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function migrated() {
	rawClient(openDb(file)).close();
	return new Database(file);
}

// Undo the newest migration (0015 added order_lines.set_aside_qty) so it can run again.
function makePending(raw: Database.Database) {
	raw.exec('ALTER TABLE order_lines DROP COLUMN set_aside_qty');
	raw.exec(
		'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT MAX(created_at) FROM __drizzle_migrations)'
	);
}

describe('migration awareness', () => {
	it('a fresh file is new and has no pending migrations', () => {
		const raw = new Database(file);
		expect(isNewDatabase(raw)).toBe(true);
		expect(hasPendingMigrations(raw)).toBe(false);
		expect(appliedLastWhen(raw)).toBeNull();
		raw.close();
	});

	it('a fully migrated db has none pending and is not newer', () => {
		const raw = migrated();
		expect(isNewDatabase(raw)).toBe(false);
		expect(appliedLastWhen(raw)).toBe(journalLastWhen());
		expect(hasPendingMigrations(raw)).toBe(false);
		expect(isNewerThanApp(raw)).toBe(false);
		raw.close();
	});

	it('a db missing the last migration is pending', () => {
		const raw = migrated();
		makePending(raw);
		expect(hasPendingMigrations(raw)).toBe(true);
		expect(isNewerThanApp(raw)).toBe(false);
		raw.close();
	});

	it('a db with a later created_at is newer', () => {
		const raw = migrated();
		raw
			.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)')
			.run('x', journalLastWhen() + 1);
		expect(isNewerThanApp(raw)).toBe(true);
		expect(hasPendingMigrations(raw)).toBe(false);
		raw.close();
	});

	it('beforeMigrate runs once when pending and not when current', () => {
		const raw = migrated();
		makePending(raw);
		raw.close();
		const hook = vi.fn();
		rawClient(openDb(file, { beforeMigrate: hook })).close();
		expect(hook).toHaveBeenCalledTimes(1);
		rawClient(openDb(file, { beforeMigrate: hook })).close();
		expect(hook).toHaveBeenCalledTimes(1);
	});

	it('beforeMigrate does not run on a new database', () => {
		const hook = vi.fn();
		rawClient(openDb(file, { beforeMigrate: hook })).close();
		expect(hook).not.toHaveBeenCalled();
	});

	it('a throwing beforeMigrate does not stop migration', () => {
		const raw = migrated();
		makePending(raw);
		raw.close();
		const db = openDb(file, {
			beforeMigrate: () => {
				throw new Error('boom');
			}
		});
		const client = rawClient(db);
		expect(appliedLastWhen(client)).toBe(journalLastWhen());
		client.close();
	});

	it('rawSettings reads business name and time zone, and falls back', () => {
		const fresh = new Database(file);
		expect(rawSettings(fresh)).toEqual({ businessName: '', timeZone: 'UTC' });
		fresh.close();
		const raw = migrated();
		expect(rawSettings(raw)).toEqual({ businessName: '', timeZone: 'UTC' });
		raw
			.prepare(
				"INSERT INTO settings (id, business_name, currency, timezone, updated_at) VALUES (1, 'Sweet Co', 'USD', 'America/Chicago', 0)"
			)
			.run();
		expect(rawSettings(raw)).toEqual({ businessName: 'Sweet Co', timeZone: 'America/Chicago' });
		raw.close();
	});
});

describe('closeDb', () => {
	const old = process.env.DATA_DIR;
	afterEach(() => {
		closeDb();
		if (old === undefined) delete process.env.DATA_DIR;
		else process.env.DATA_DIR = old;
	});

	it('closeDb then getDb reopens', () => {
		process.env.DATA_DIR = dir;
		const a = getDb();
		expect(getDb()).toBe(a);
		closeDb();
		expect(rawClient(a).open).toBe(false);
		const b = getDb();
		expect(b).not.toBe(a);
		expect(rawClient(b).open).toBe(true);
	});
});
