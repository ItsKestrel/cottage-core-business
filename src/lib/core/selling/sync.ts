import { eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { clientSubmissions, writeOffs } from '../db/schema';
import { ValidationError } from '../errors';
import { createEvent, getEvent } from '../events/events';
import { undoGiveaway } from './leftovers';
import { setTill } from './till';
import { getSale, giveawayIds, recordGiveaway, recordSale, undoElapsed, voidSale } from './sales';
import { parseOp, type SyncOp, type SyncResult } from '../../sync-ops';

/** Undo is offered right after a sale; past this it is a void from Sales. */
export const UNDO_WINDOW_MS = 5 * 60_000;

const UNDONE = 'Undone';

/** Applies one op. Throws ValidationError when it can't be. The caller has a transaction open. */
export async function applyOp(
	db: CoreDb,
	op: SyncOp,
	ctx: { userId: string; now: number }
): Promise<void> {
	switch (op.kind) {
		case 'sale':
			await recordSale(db, { ...op, userId: ctx.userId, lines: op.lines });
			return;
		case 'giveaway':
			await recordGiveaway(db, { ...op, userId: ctx.userId });
			return;
		case 'undo': {
			const sale = await getSale(db, op.saleId);
			if (!sale) throw new ValidationError({ sale: 'Sale not found' });
			// A retry of an undo that already applied.
			if (sale.voidedAt !== null && sale.voidReason === UNDONE) return;
			if (undoElapsed(op.at, sale.occurredAt, sale.createdAt, ctx.now) > UNDO_WINDOW_MS)
				throw new ValidationError({ sale: 'Too late to undo here - void it from Sales' });
			await voidSale(db, sale.id, UNDONE, ctx.now);
			return;
		}
		case 'undoGiveaway': {
			const ids = await giveawayIds(db, op.giveawayId);
			let done = true;
			for (const id of ids) {
				const w = await db
					.select({ at: writeOffs.voidedAt, why: writeOffs.voidReason })
					.from(writeOffs)
					.where(eq(writeOffs.id, id))
					.get();
				if (!(w?.at != null && w.why === UNDONE)) {
					done = false;
					break;
				}
			}
			if (ids.length > 0 && done) return;
			await undoGiveaway(db, ids, ctx.now, UNDO_WINDOW_MS, op.at);
			return;
		}
		case 'event':
			// A retry of an event already made. Two devices' events of the same name stay two.
			if (await getEvent(db, op.id)) return;
			// The device's clock may run ahead: never later than the server's now.
			await createEvent(
				db,
				{ name: op.name, date: op.date },
				{ id: op.id, now: Math.min(op.createdAt, ctx.now) }
			);
			return;
		case 'till': {
			// A retry of a till entry already applied: a later correction must stand.
			if (await db.select().from(clientSubmissions).where(eq(clientSubmissions.id, op.id)).get())
				return;
			await setTill(db, {
				eventId: op.eventId,
				day: op.day,
				field: op.field,
				cents: op.cents,
				// The device's clock may run ahead: never later than the server's now.
				at: Math.min(op.at, ctx.now),
				userId: ctx.userId
			});
			await db
				.insert(clientSubmissions)
				.values({ id: op.id, kind: 'till', result: '{}', createdAt: ctx.now })
				.run();
			return;
		}
	}
}

const idOf = (raw: unknown): string => {
	const id = raw && typeof raw === 'object' ? (raw as { id?: unknown }).id : undefined;
	return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
};

/**
 * Applies device ops in order, each in its own transaction. A bad op is rejected and the rest go
 * on; an unexpected error stops the batch, and that op and every one after it are retried later.
 */
export async function applyOps(
	db: CoreDb,
	ops: unknown[],
	ctx: { userId: string; now: number }
): Promise<SyncResult[]> {
	const results: SyncResult[] = [];
	let failed = false;
	for (const raw of ops) {
		const id = idOf(raw);
		if (failed) {
			results.push({ id, status: 'retry' });
			continue;
		}
		const op = parseOp(raw);
		if (!op) {
			results.push({ id, status: 'rejected', message: 'Something went wrong' });
			continue;
		}
		try {
			await withTransaction(db, async (tx) => await applyOp(tx, op, ctx));
			results.push({ id, status: 'ok' });
		} catch (e) {
			if (e instanceof ValidationError) {
				results.push({
					id,
					status: 'rejected',
					message: Object.values(e.fields)[0] ?? 'Something went wrong'
				});
				continue;
			}
			console.error('sell sync: op failed', id, e);
			failed = true;
			results.push({ id, status: 'retry' });
		}
	}
	return results;
}
