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

function apply(db: CoreDb, op: SyncOp, ctx: { userId: string; now: number }): void {
	switch (op.kind) {
		case 'sale':
			recordSale(db, { ...op, userId: ctx.userId, lines: op.lines });
			return;
		case 'giveaway':
			recordGiveaway(db, { ...op, userId: ctx.userId });
			return;
		case 'undo': {
			const sale = getSale(db, op.saleId);
			if (!sale) throw new ValidationError({ sale: 'Sale not found' });
			// A retry of an undo that already applied.
			if (sale.voidedAt !== null && sale.voidReason === UNDONE) return;
			if (undoElapsed(op.at, sale.occurredAt, sale.createdAt, ctx.now) > UNDO_WINDOW_MS)
				throw new ValidationError({ sale: 'Too late to undo here - void it from Sales' });
			voidSale(db, sale.id, UNDONE, ctx.now);
			return;
		}
		case 'undoGiveaway': {
			const ids = giveawayIds(db, op.giveawayId);
			const done = ids.every((id) => {
				const w = db
					.select({ at: writeOffs.voidedAt, why: writeOffs.voidReason })
					.from(writeOffs)
					.where(eq(writeOffs.id, id))
					.get();
				return w?.at != null && w.why === UNDONE;
			});
			if (ids.length > 0 && done) return;
			undoGiveaway(db, ids, ctx.now, UNDO_WINDOW_MS, op.at);
			return;
		}
		case 'event':
			// A retry of an event already made. Two devices' events of the same name stay two.
			if (getEvent(db, op.id)) return;
			// The device's clock may run ahead: never later than the server's now.
			createEvent(
				db,
				{ name: op.name, date: op.date },
				{ id: op.id, now: Math.min(op.createdAt, ctx.now) }
			);
			return;
		case 'till': {
			// A retry of a till entry already applied: a later correction must stand.
			if (db.select().from(clientSubmissions).where(eq(clientSubmissions.id, op.id)).get()) return;
			setTill(db, {
				eventId: op.eventId,
				day: op.day,
				field: op.field,
				cents: op.cents,
				// The device's clock may run ahead: never later than the server's now.
				at: Math.min(op.at, ctx.now),
				userId: ctx.userId
			});
			db.insert(clientSubmissions)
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
export function applyOps(
	db: CoreDb,
	ops: unknown[],
	ctx: { userId: string; now: number }
): SyncResult[] {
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
			withTransaction(db, async (tx) => apply(tx, op, ctx));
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
