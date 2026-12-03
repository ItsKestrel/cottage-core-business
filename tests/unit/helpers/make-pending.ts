import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

type Journal = { entries: { tag: string; when: number }[] };

/** A fresh database file migrated with every migration but the newest one. */
function migratedToSecondNewest(dir: string): string {
	const source = resolve(process.cwd(), 'drizzle');
	const journal = JSON.parse(
		readFileSync(join(source, 'meta', '_journal.json'), 'utf8')
	) as Journal;
	const kept = { ...journal, entries: journal.entries.slice(0, -1) };
	const folder = join(dir, 'drizzle');
	mkdirSync(join(folder, 'meta'), { recursive: true });
	writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(kept));
	for (const e of kept.entries)
		copyFileSync(join(source, `${e.tag}.sql`), join(folder, `${e.tag}.sql`));
	const file = join(dir, 'pending.db');
	const sqlite = new Database(file);
	migrate(drizzle(sqlite), { migrationsFolder: folder });
	sqlite.close();
	return file;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Columns the older schema requires but the current one dropped, with an SQL expression over the
 * current row that gives their old value. Only a column missing from the current table is used.
 */
const DROPPED: Record<string, Record<string, string>> = {
	// 0019 turned users.role into users.areas
	users: { role: `CASE WHEN areas LIKE '%"admin"%' THEN 'owner' ELSE 'helper' END` }
};

/**
 * Puts the database back to the schema before the newest migration, keeping its rows, so that
 * migration is pending and runs again on the next open. Works for whichever migration is newest:
 * the older schema comes from migrating a fresh file without it.
 */
export function makePending(raw: Database.Database): void {
	const dir = mkdtempSync(join(tmpdir(), 'cfa-pending-'));
	const fk = raw.pragma('foreign_keys', { simple: true });
	try {
		const older = migratedToSecondNewest(dir);
		const copy = join(dir, 'current.db');
		raw.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);

		raw.pragma('foreign_keys = OFF');
		const objects = raw
			.prepare(
				"SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type IN ('table', 'view', 'trigger')"
			)
			.all() as { type: string; name: string }[];
		for (const o of objects.filter((o) => o.type !== 'table'))
			raw.exec(`DROP ${o.type.toUpperCase()} IF EXISTS ${quote(o.name)}`);
		for (const o of objects.filter((o) => o.type === 'table'))
			raw.exec(`DROP TABLE IF EXISTS ${quote(o.name)}`);

		raw.prepare('ATTACH DATABASE ? AS p').run(older);
		raw.prepare('ATTACH DATABASE ? AS o').run(copy);
		const schema = raw
			.prepare(
				"SELECT type, name, sql FROM p.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'"
			)
			.all() as { type: string; name: string; sql: string }[];
		const order = ['table', 'index', 'view', 'trigger'];
		schema.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
		for (const o of schema.filter((o) => o.type === 'table')) raw.exec(o.sql);

		const columns = (db: string, table: string) =>
			(
				raw.prepare(`SELECT name FROM pragma_table_info(?, ?)`).all(table, db) as {
					name: string;
				}[]
			).map((c) => c.name);
		for (const { name } of schema.filter((o) => o.type === 'table')) {
			// the older migration history comes from the fresh file; every other row from the copy
			const from = name === '__drizzle_migrations' ? 'p' : 'o';
			const old = new Set(columns(from, name));
			const mine = columns('main', name);
			const shared = mine.filter((c) => old.has(c));
			if (shared.length === 0) continue;
			const derived = Object.entries(from === 'o' ? (DROPPED[name] ?? {}) : {}).filter(
				([c]) => mine.includes(c) && !old.has(c)
			);
			const list = [...shared, ...derived.map(([c]) => c)].map(quote).join(', ');
			const values = [...shared.map(quote), ...derived.map(([, sql]) => sql)].join(', ');
			raw.exec(
				`INSERT INTO main.${quote(name)} (${list}) SELECT ${values} FROM ${from}.${quote(name)}`
			);
		}
		for (const o of schema.filter((o) => o.type !== 'table')) raw.exec(o.sql);
		raw.exec('DETACH DATABASE p');
		raw.exec('DETACH DATABASE o');
	} finally {
		raw.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
		rmSync(dir, { recursive: true, force: true });
	}
}
