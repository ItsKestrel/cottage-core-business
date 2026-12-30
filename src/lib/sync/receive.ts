// What changed on the server since a device last asked, and putting it in the device's records.
import { and, countDistinct, eq, gt, inArray, min, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { withTransaction } from '../core/db/transaction';
import type { CoreDb } from '../core/db/types';
import { changes, items, users } from '../core/db/schema';
import { SYNCED, unrecorded, type SyncedTable } from './tables';
import type { Person, Received, ReceivedRow, RowRef } from './types';

/** Past this a full copy is quicker. */
const MAX_ROWS = 20_000;
const AT_ONCE = 500;

const tables = new Map(SYNCED.map((t) => [t.name, t]));
const keyColumns = (t: SyncedTable): SQLiteColumn[] => {
	const { columns } = getTableConfig(t.table);
	return t.key.map((k) => columns.find((c) => c.name === k)!);
};

/** The key's values; null when it isn't a key of that table. */
function valuesOf(ref: RowRef): unknown[] | null {
	const table = tables.get(ref.table);
	if (!table) return null;
	let values: unknown;
	try {
		values = JSON.parse(ref.key);
	} catch {
		return null;
	}
	const ok =
		Array.isArray(values) &&
		values.length === table.key.length &&
		values.every((v) => typeof v === 'string' || typeof v === 'number');
	return ok ? (values as unknown[]) : null;
}
export const isRowRef = (ref: RowRef): boolean => valuesOf(ref) !== null;

function* inParts<T>(all: T[]): Generator<T[]> {
	for (let i = 0; i < all.length; i += AT_ONCE) yield all.slice(i, i + AT_ONCE);
}

/** The number of the last change noted, even if it has been removed since. */
export async function lastChange(db: CoreDb): Promise<number> {
	const row = await db
		.select({ n: sql<number>`seq` })
		.from(sql`sqlite_sequence`)
		.where(sql`name = 'changes'`)
		.get();
	return row?.n ?? 0;
}

/** The rows as they are now; one that isn't there has none. */
async function rowsOf(db: CoreDb, refs: RowRef[]): Promise<ReceivedRow[]> {
	const byTable = new Map<string, Set<string>>();
	for (const r of refs)
		byTable.set(r.table, (byTable.get(r.table) ?? new Set()).add(JSON.stringify(valuesOf(r))));
	const out: ReceivedRow[] = [];
	for (const [name, keys] of byTable) {
		const t = tables.get(name)!;
		const columns = keyColumns(t);
		const from = t.table as typeof items;
		for (const part of inParts([...keys])) {
			const wanted = part.map((key) => valuesOf({ table: name, key })!);
			const found = new Map<string, Record<string, unknown>>();
			const rows: Record<string, unknown>[] = [];
			if (columns.length === 1)
				rows.push(
					...(await db
						.select()
						.from(from)
						.where(inArray(columns[0], wanted.map(([v]) => v) as string[]))
						.all())
				);
			else
				for (const values of wanted)
					rows.push(
						...(await db
							.select()
							.from(from)
							.where(and(...columns.map((c, i) => eq(c, values[i]))))
							.all())
					);
			const properties = Object.entries(t.table);
			const property = (c: SQLiteColumn) => properties.find(([, x]) => x === c)![0];
			for (const row of rows) found.set(JSON.stringify(columns.map((c) => row[property(c)])), row);
			for (const key of part)
				out.push({
					table: name,
					key,
					row: found.get(key) ?? null
				});
		}
	}
	return out;
}

/**
 * Every row changed after change number `since`, and the ones in `also`, as they are now. Null when
 * some of those changes are no longer known, or there are too many: a full copy is needed.
 */
export async function changedRows(
	db: CoreDb,
	since: number,
	also: RowRef[]
): Promise<Received | null> {
	const upTo = await lastChange(db);
	const first =
		(
			await db
				.select({ n: min(changes.n) })
				.from(changes)
				.get()
		)?.n ?? upTo + 1;
	if (since > upTo || since < first - 1) return null;
	const many = await db
		.select({ n: countDistinct(sql`${changes.tableName} || ${changes.rowKey}`) })
		.from(changes)
		.where(gt(changes.n, since))
		.get();
	if ((many?.n ?? 0) > MAX_ROWS) return null;
	const changed = await db
		.selectDistinct({ table: changes.tableName, key: changes.rowKey })
		.from(changes)
		.where(gt(changes.n, since))
		.all();
	const people: Person[] = (await db.select().from(users).orderBy(users.createdAt).all()).map(
		(u) => ({ id: u.id, displayName: u.displayName, active: u.disabledAt === null })
	);
	return { upTo, rows: await rowsOf(db, [...changed, ...also.filter(isRowRef)]), people };
}

/** A person as a device knows them: a name, and nothing to sign in with. */
async function putPeople(t: CoreDb, people: Person[]): Promise<void> {
	for (const p of people) {
		const now = { displayName: p.displayName, disabledAt: p.active ? null : 1 };
		await t
			.insert(users)
			.values({ id: p.id, username: p.id, passwordHash: '', areas: '[]', createdAt: 0, ...now })
			.onConflictDoUpdate({ target: users.id, set: now })
			.run();
	}
}

/**
 * On a device: makes its rows what the server says. All go before any comes in, so two that
 * swapped names don't clash; links between them are checked when it's all in, and if one is
 * broken nothing has changed.
 */
export async function putRows(db: CoreDb, received: Received): Promise<void> {
	await withTransaction(db, async (t) => {
		await t.run(sql.raw('PRAGMA defer_foreign_keys = ON'));
		await unrecorded(t, async () => {
			await putPeople(t, received.people);
			for (const r of received.rows) {
				const table = tables.get(r.table);
				const values = valuesOf(r);
				if (!table || !values) throw new Error(`Unknown row ${r.table} ${r.key}`);
				await t
					.delete(table.table)
					.where(and(...keyColumns(table).map((c, i) => eq(c, values[i]))))
					.run();
			}
			for (const r of received.rows)
				if (r.row)
					await t
						.insert(tables.get(r.table)!.table)
						.values(r.row as never)
						.run();
		});
	});
}
