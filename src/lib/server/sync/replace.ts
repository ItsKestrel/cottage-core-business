// Makes a device's records the server's, keeping the server's own people, sign-ins and devices.
import type Database from 'better-sqlite3';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { getTableName, is } from 'drizzle-orm';
import * as schema from '../../core/db/schema';
import { restoreBackup } from '../backup/restore';

const tables = Object.values(schema).filter((t): t is SQLiteTable & typeof t => is(t, SQLiteTable));

/** The server's own: they stay as they were. */
const KEPT: string[] = [schema.users, schema.sessions, schema.syncDevices, schema.syncReceipts].map(
	(t) => getTableName(t)
);
/** About records that are no longer here. */
const EMPTIED: string[] = [schema.syncIdMatches, schema.editHistory].map((t) => getTableName(t));

/** Every column that says who did something. */
export const personColumns = (): [table: string, column: string][] =>
	tables.flatMap((t) => {
		const { name, columns, foreignKeys } = getTableConfig(t);
		if (KEPT.includes(name) || EMPTIED.includes(name)) return [];
		const people = foreignKeys
			.map((k) => k.reference())
			.filter((r) => r.foreignTable === schema.users)
			.flatMap((r) => r.columns.map((c) => c.name));
		return columns
			.map((c) => c.name)
			.filter((c) => c === 'created_by' || c === 'updated_by' || people.includes(c))
			.map((c): [string, string] => [name, c]);
	});

/** Run on the records just unpacked; `previous` is the database they take the place of. */
function keepServersOwn(sqlite: Database.Database, previous: string, from: string, to: string) {
	sqlite.pragma('foreign_keys = OFF');
	sqlite.prepare('ATTACH ? AS previous').run(previous);
	try {
		sqlite.transaction(() => {
			for (const name of [...KEPT, ...EMPTIED]) sqlite.exec(`DELETE FROM main."${name}"`);
			for (const name of KEPT) {
				const columns = getTableConfig(tables.find((t) => getTableName(t) === name)!)
					.columns.map((c) => `"${c.name}"`)
					.join(', ');
				sqlite.exec(
					`INSERT INTO main."${name}" (${columns}) SELECT ${columns} FROM previous."${name}"`
				);
			}
			for (const [table, column] of personColumns())
				sqlite
					.prepare(`UPDATE main."${table}" SET "${column}" = ? WHERE "${column}" = ?`)
					.run(to, from);
			sqlite.exec('UPDATE main.sync_state SET recording = 1');
			const broken = sqlite.pragma('main.foreign_key_check') as unknown[];
			if (broken.length) throw new Error('some records point at others that are missing');
		})();
	} finally {
		sqlite.exec('DETACH previous');
		sqlite.pragma('foreign_keys = ON');
	}
}

/**
 * Puts a device's records in place of the server's, after a before-restore backup. `person` is
 * the device's own person: what they made becomes made by `userId`. The caller holds runExclusive.
 */
export async function replaceRecords(
	zipPath: string,
	o: { person: string; userId: string }
): Promise<void> {
	await restoreBackup(zipPath, {
		freshInstall: false,
		prepare: (sqlite, previous) => keepServersOwn(sqlite, previous, o.person, o.userId)
	});
}
