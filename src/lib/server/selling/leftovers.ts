import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { writeOffs } from '../db/schema';
import { ValidationError } from '../errors';
import { flagIfShort, freeze, recomputeProduct, voidProductMovementsFor } from '../products/stock';
import { QTY_ERROR, checkEvent, insertProductWriteOff, isInt } from './sales';

/** 'donated' can be added later (spec 7.12) as another outcome beside given_away. */
export type LeftoverOutcome = 'stock' | 'frozen' | 'given_away' | 'tossed';

export type LeftoversInput = {
	eventId: string | null;
	occurredAt: number;
	userId: string | null;
	entries: { productId: string; qty: number; outcome: LeftoverOutcome; reason?: string }[];
};

/**
 * End of day: what happens to the unsold goods. Back to stock writes nothing;
 * frozen moves fresh to frozen; given away and tossed are write-offs at cost
 * taken from fresh. All in one transaction.
 */
export function recordLeftovers(
	db: AppDb,
	input: LeftoversInput
): { frozen: number; givenAway: number; tossed: number } {
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		if (!(typeof input.occurredAt === 'number' && Number.isFinite(input.occurredAt)))
			throw new ValidationError({ occurredAt: 'Enter a valid date' });
		checkEvent(t, input.eventId);
		const out = { frozen: 0, givenAway: 0, tossed: 0 };
		for (const e of input.entries ?? []) {
			if (e.outcome === 'stock') continue;
			if (!(isInt(e.qty) && e.qty >= 1)) throw new ValidationError({ qty: QTY_ERROR });
			const base = { productId: e.productId, qty: e.qty, occurredAt: input.occurredAt };
			if (e.outcome === 'frozen') {
				freeze(t, { ...base, userId: input.userId });
				// Freezing more than is fresh takes fresh below zero.
				flagIfShort(t, e.productId, input.occurredAt);
				out.frozen += e.qty;
				continue;
			}
			const reason = e.reason?.trim();
			if (e.outcome === 'tossed' && !reason)
				throw new ValidationError({ reason: 'Choose why it was tossed' });
			insertProductWriteOff(t, {
				...base,
				id: crypto.randomUUID(),
				kind: e.outcome,
				eventId: input.eventId,
				reason: reason || 'Leftover',
				userId: input.userId,
				freshOnly: true
			});
			if (e.outcome === 'tossed') out.tossed += e.qty;
			else out.givenAway += e.qty;
		}
		return out;
	});
}

/** Voids a write-off and its stock row, then recomputes the product. */
export function voidWriteOff(db: AppDb, id: string, reason: string, now: number): void {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Enter a reason' });
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const row = t.select().from(writeOffs).where(eq(writeOffs.id, id)).get();
		if (!row) throw new ValidationError({ writeOff: 'Write-off not found' });
		if (row.voidedAt !== null) throw new ValidationError({ writeOff: 'This is already voided' });
		t.update(writeOffs).set({ voidedAt: now, voidReason: why }).where(eq(writeOffs.id, id)).run();
		voidProductMovementsFor(t, 'writeOff', [id], why, now);
		if (row.productId) recomputeProduct(t, row.productId);
	});
}

/**
 * Undo right after a giveaway: voids each of its write-offs with the reason `Undone`, all or
 * none. Only giveaways made within `windowMs`; past that they are voided from the product page.
 */
export function undoGiveaway(db: AppDb, ids: string[], now: number, windowMs: number): number {
	if (ids.length === 0) throw new ValidationError({ writeOff: 'Giveaway not found' });
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		for (const id of ids) {
			const row = t.select().from(writeOffs).where(eq(writeOffs.id, id)).get();
			if (!row || row.kind !== 'given_away')
				throw new ValidationError({ writeOff: 'Giveaway not found' });
			if (row.voidedAt !== null) throw new ValidationError({ writeOff: 'Already undone' });
			if (now - row.createdAt > windowMs)
				throw new ValidationError({
					writeOff: 'Too late to undo here - void it from the product page'
				});
		}
		for (const id of ids) voidWriteOff(t, id, 'Undone', now);
		return ids.length;
	});
}
