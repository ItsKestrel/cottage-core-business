import type Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function journalLastWhen(): number {
	const path = resolve(process.cwd(), 'drizzle', 'meta', '_journal.json');
	const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { when: number }[] };
	return Math.max(0, ...journal.entries.map((e) => e.when));
}

export function appliedLastWhen(sqlite: Database.Database): number | null {
	try {
		const row = sqlite.prepare('SELECT MAX(created_at) AS m FROM __drizzle_migrations').get() as
			{ m: number | string | null } | undefined;
		return row?.m == null ? null : Number(row.m);
	} catch {
		return null;
	}
}

export function isNewDatabase(sqlite: Database.Database): boolean {
	const row = sqlite
		.prepare(
			"SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
		)
		.get() as { n: number };
	return row.n === 0;
}

export function hasPendingMigrations(sqlite: Database.Database): boolean {
	return !isNewDatabase(sqlite) && (appliedLastWhen(sqlite) ?? 0) < journalLastWhen();
}

export function isNewerThanApp(sqlite: Database.Database): boolean {
	return (appliedLastWhen(sqlite) ?? 0) > journalLastWhen();
}

export function rawSettings(sqlite: Database.Database): { businessName: string; timeZone: string } {
	try {
		const row = sqlite.prepare('SELECT business_name, timezone FROM settings LIMIT 1').get() as
			{ business_name: string | null; timezone: string | null } | undefined;
		return { businessName: row?.business_name ?? '', timeZone: row?.timezone || 'UTC' };
	} catch {
		return { businessName: '', timeZone: 'UTC' };
	}
}
