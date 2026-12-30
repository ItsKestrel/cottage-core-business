// What edited records said before, so the version an edit replaced can still be seen and put back.
import { and, asc, desc, eq, inArray, isNotNull, lt, lte, max, min } from 'drizzle-orm';
import { clock, newId } from '../core/action-scope';
import type { CoreDb } from '../core/db/types';
import { changes, editHistory, syncDevices, syncReceipts, users } from '../core/db/schema';
import type { Files } from '../core/files';
import type { Around } from '../backend/run';
import { recordForm, sameForm } from './records';
import { fieldsOf, RULES, ruleKey } from './rules';
import type { RecordForm, RecordKind, RecordRef } from './types';

/** How long edit history, receipts and a silent device's place are kept. */
export const KEEP_MS = 90 * 86_400_000;

/** A part of a record is kept with the whole of it. */
const WHOLE: Partial<Record<RecordKind, RecordKind>> = {
	'product-sale': 'product',
	'order-items': 'order'
};
export const wholeOf = (ref: RecordRef): RecordRef => ({
	kind: WHOLE[ref.kind] ?? ref.kind,
	id: ref.id
});

/** With no device ever connected there's no one's edit to compare with, and nothing is kept. */
const isKept = async (db: CoreDb) =>
	!!(await db.select({ id: syncDevices.id }).from(syncDevices).get());

/** Runs an edit and, if the record then says something else, keeps what it said before. */
export async function withHistory<T>(
	o: { db: CoreDb; files: Files; ref: RecordRef; userId: string | null },
	fn: () => Promise<T>
): Promise<T> {
	const { db, files, userId } = o;
	if (!(await isKept(db))) return await fn();
	const ref = wholeOf(o.ref);
	const before = await recordForm(db, files, ref);
	const picture = before?.photo ? await files.read('photos', before.photo.name) : null;
	const result = await fn();
	const after = await recordForm(db, files, ref);
	if (!before || sameForm(before, after)) return result;
	const id = newId('edit-history');
	let photo: string | null = null;
	if (picture && before.photo!.sha256 !== after?.photo?.sha256) {
		photo = `${id}${before.photo!.name.slice(before.photo!.name.lastIndexOf('.'))}`;
		await files.write('replaced', photo, picture);
	}
	await db
		.insert(editHistory)
		.values({
			id,
			kind: ref.kind,
			recordId: ref.id,
			before: JSON.stringify(
				photo ? { ...before, photo: { ...before.photo!, area: 'replaced', name: photo } } : before
			),
			photo,
			at: clock(),
			userId
		})
		.run();
	return result;
}

/** Every edit done through a page keeps what it replaced (see dispatchAction). */
export const keepHistory: Around = async (e, action, run) => {
	const rule = RULES[ruleKey(e.routeId, action)];
	if (rule?.class !== 'edits') return await run();
	const ref = rule.record({ params: e.params, fields: fieldsOf(e.formData) });
	return await withHistory({ db: e.db, files: e.files, ref, userId: e.user?.id ?? null }, run);
};

export type LastEdit = { at: number; byName: string | null; before: RecordForm };

/** The latest edit of a record: when, by whom, and what it said before. */
export async function lastEdit(db: CoreDb, ref: RecordRef): Promise<LastEdit | null> {
	const { kind, id } = wholeOf(ref);
	const row = await db
		.select({ at: editHistory.at, before: editHistory.before, byName: users.displayName })
		.from(editHistory)
		.leftJoin(users, eq(users.id, editHistory.userId))
		.where(and(eq(editHistory.kind, kind), eq(editHistory.recordId, id)))
		.orderBy(desc(editHistory.at), desc(editHistory.id))
		.get();
	return row ? { ...row, before: JSON.parse(row.before) as RecordForm } : null;
}

/** Drops what is older than it's kept, and the changes every connected device has. */
export async function pruneSync(db: CoreDb, files: Files, now: number): Promise<void> {
	const oldest = now - KEEP_MS;
	const old = await db
		.select({ id: editHistory.id, photo: editHistory.photo })
		.from(editHistory)
		.where(lt(editHistory.at, oldest))
		.orderBy(asc(editHistory.at))
		.all();
	for (const h of old) if (h.photo) await files.remove('replaced', h.photo);
	for (let i = 0; i < old.length; i += 500)
		await db
			.delete(editHistory)
			.where(
				inArray(
					editHistory.id,
					old.slice(i, i + 500).map((h) => h.id)
				)
			)
			.run();
	// A restore leaves pictures behind that its history doesn't know.
	const named = await db
		.select({ photo: editHistory.photo })
		.from(editHistory)
		.where(isNotNull(editHistory.photo))
		.all();
	for (const name of await files.list('replaced'))
		if (!named.some((h) => h.photo === name)) await files.remove('replaced', name);
	await db.delete(syncReceipts).where(lt(syncReceipts.at, oldest)).run();
	const kept = (
		await db
			.select({ n: min(syncDevices.receivedN) })
			.from(syncDevices)
			.where(isNotNull(syncDevices.tokenHash))
			.get()
	)?.n;
	const aged = (
		await db
			.select({ n: max(changes.n) })
			.from(changes)
			.where(lt(changes.at, oldest))
			.get()
	)?.n;
	await db
		.delete(changes)
		.where(
			kept === null || kept === undefined ? undefined : lte(changes.n, Math.max(kept, aged ?? 0))
		)
		.run();
}
