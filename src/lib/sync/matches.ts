import { eq } from 'drizzle-orm';
import { withTransaction } from '../core/db/transaction';
import type { CoreDb } from '../core/db/types';
import { items, syncIdMatches } from '../core/db/schema';
import { SYNCED } from './tables';

async function isHere(db: CoreDb, id: string): Promise<boolean> {
	for (const { table, key } of SYNCED) {
		if (key.length !== 1 || key[0] !== 'id') continue;
		const t = table as typeof items;
		if (await db.select({ id: t.id }).from(t).where(eq(t.id, id)).get()) return true;
	}
	return false;
}

/**
 * Notes that a device's records are the same as ones here, chosen by its person. False, with none
 * of them saved, when one of those isn't here.
 */
export async function saveMatches(
	db: CoreDb,
	deviceId: string,
	matches: { from: string; to: string }[]
): Promise<boolean> {
	for (const m of matches) if (!(await isHere(db, m.to))) return false;
	await withTransaction(db, async (t) => {
		for (const m of matches)
			await t
				.insert(syncIdMatches)
				.values({ deviceId, fromId: m.from, toId: m.to })
				.onConflictDoUpdate({
					target: [syncIdMatches.deviceId, syncIdMatches.fromId],
					set: { toId: m.to }
				})
				.run();
	});
	return true;
}
