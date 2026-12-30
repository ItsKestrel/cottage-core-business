// Which tables a connected device has a copy of, and the triggers that note each change to them.
import { eq, getTableName, is, sql } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { CoreDb } from '../core/db/types';
import * as schema from '../core/db/schema';

/** People, sign-ins and what syncing keeps for itself. */
const LEFT_OUT: SQLiteTable[] = [
	schema.users,
	schema.sessions,
	schema.clientSubmissions,
	schema.changes,
	schema.syncState,
	schema.syncDevices,
	schema.syncReceipts,
	schema.syncIdMatches,
	schema.editHistory
];
export const NOT_SYNCED: readonly string[] = LEFT_OUT.map((t) => getTableName(t));

export type SyncedTable = {
	name: string;
	/** Its key's columns, as named in the database. */
	key: readonly string[];
	table: SQLiteTable;
};

export const SYNCED: readonly SyncedTable[] = Object.values(schema)
	.filter((t): t is SQLiteTable & typeof t => is(t, SQLiteTable))
	.filter((t) => !NOT_SYNCED.includes(getTableName(t)))
	.map((table) => {
		const { name, columns, primaryKeys } = getTableConfig(table);
		const key = primaryKeys.length
			? primaryKeys[0].columns.map((c) => c.name)
			: columns.filter((c) => c.primary).map((c) => c.name);
		return { name, key, table };
	});

/** A row's key as `changes` holds it: a JSON array of its values. */
export const rowKey = (values: unknown[]): string => JSON.stringify(values);

function triggersOf({ name, key }: SyncedTable): Record<string, string> {
	const note = (row: 'NEW' | 'OLD', when = '1') =>
		`INSERT INTO changes (table_name, row_key, at) SELECT '${name}', json_array(${key
			.map((k) => `${row}."${k}"`)
			.join(', ')}), CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE ${when};`;
	const moved = key.map((k) => `NEW."${k}" IS NOT OLD."${k}"`).join(' OR ');
	const trigger = (event: string, body: string) => {
		const id = `sync_${name}_${event}`;
		return [
			id,
			`CREATE TRIGGER ${id} AFTER ${event.toUpperCase()} ON "${name}" WHEN (SELECT recording FROM sync_state) = 1 BEGIN ${body} END`
		] as const;
	};
	return Object.fromEntries([
		trigger('insert', note('NEW')),
		trigger('update', `${note('NEW')} ${note('OLD', moved)}`),
		trigger('delete', note('OLD'))
	]);
}

const TRIGGERS: Record<string, string> = Object.assign({}, ...SYNCED.map(triggersOf));

/** What a host asks its database for, to hand to `triggersToMake`. */
export const LIST_TRIGGERS = "SELECT name, sql FROM sqlite_master WHERE type = 'trigger'";

/**
 * The statements that bring the triggers up to date. Run whenever the database is opened: a
 * migration that rebuilds a table takes its triggers with it.
 */
export function triggersToMake(existing: { name: string; sql: string }[]): string[] {
	const have = new Map(existing.map((t) => [t.name, t.sql]));
	return Object.entries(TRIGGERS).flatMap(([name, text]) =>
		have.get(name) === text ? [] : [...(have.has(name) ? [`DROP TRIGGER ${name}`] : []), text]
	);
}

export async function isRecording(db: CoreDb): Promise<boolean> {
	return !!(await db.select().from(schema.syncState).get())?.recording;
}

/**
 * Starts or stops noting changes. Nothing was noted during a gap, so starting forgets what came
 * before it and moves the numbering on: a device with an older number needs a full copy.
 */
export async function setRecording(db: CoreDb, on: boolean): Promise<void> {
	const { changes, syncState } = schema;
	if ((await isRecording(db)) === on) return;
	await db.update(syncState).set({ recording: on }).where(eq(syncState.id, 1)).run();
	if (!on) return;
	await db.insert(changes).values({ tableName: '', rowKey: '', at: 0 }).run();
	await db.delete(changes).run();
}

/** Runs `fn` without noting its changes. */
export async function unrecorded<T>(t: CoreDb, fn: () => Promise<T>): Promise<T> {
	const on = await isRecording(t);
	if (on) await t.run(sql`UPDATE sync_state SET recording = 0`);
	const result = await fn();
	if (on) await t.run(sql`UPDATE sync_state SET recording = 1`);
	return result;
}
