import { sql } from 'drizzle-orm';
import type { CoreDb } from './types';

// How many transactions are open on each handle: 0 starts a real one, deeper levels use savepoints.
const depths = new WeakMap<object, number>();

// Concurrent callers on the same db must be serialized with runExclusive.
// Drizzle's own transaction() can't take an async callback on a synchronous driver, so the
// statements are issued by hand. `tx` is `db` itself: everything on one handle shares the
// connection's transaction.
export async function withTransaction<T>(db: CoreDb, fn: (tx: CoreDb) => Promise<T>): Promise<T> {
	const depth = depths.get(db) ?? 0;
	const name = `sp_${depth}`;
	await db.run(depth === 0 ? sql`BEGIN IMMEDIATE` : sql.raw(`SAVEPOINT ${name}`));
	depths.set(db, depth + 1);
	try {
		const result = await fn(db);
		depths.set(db, depth);
		await db.run(depth === 0 ? sql`COMMIT` : sql.raw(`RELEASE ${name}`));
		return result;
	} catch (e) {
		depths.set(db, depth);
		try {
			if (depth === 0) {
				await db.run(sql`ROLLBACK`);
			} else {
				await db.run(sql.raw(`ROLLBACK TO ${name}`));
				await db.run(sql.raw(`RELEASE ${name}`));
			}
		} catch {
			// the callback's error is the useful one; a failed rollback must not replace it
		}
		throw e;
	}
}
