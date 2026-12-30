import { eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { clientSubmissions, writeOffs } from '../db/schema';
import { ValidationError } from '../errors';
import { flagIfShort, freeze, recomputeProduct, voidProductMovementsFor } from '../products/stock';
import { QTY_ERROR, checkEvent, insertProductWriteOff, isInt, undoElapsed } from './sales';
import { clock, newId } from '../action-scope';

/** 'donated' can be added later as another outcome beside given_away. */
export type LeftoverOutcome = 'stock' | 'frozen' | 'given_away' | 'tossed';

export type LeftoversInput = {
	/** Made on the device; saving the same id twice applies once. */
	id: string;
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
export async function recordLeftovers(
	db: CoreDb,
	input: LeftoversInput
): Promise<{ frozen: number; givenAway: number; tossed: number }> {
	return await withTransaction(db, async (t) => {
		const id = typeof input.id === 'string' ? input.id.trim() : '';
		if (!id) throw new ValidationError({ leftovers: 'This save has no id - reload and try again' });
		const seen = await t.select().from(clientSubmissions).where(eq(clientSubmissions.id, id)).get();
		if (seen)
			return JSON.parse(seen.result) as { frozen: number; givenAway: number; tossed: number };
		if (!(typeof input.occurredAt === 'number' && Number.isFinite(input.occurredAt)))
			throw new ValidationError({ occurredAt: 'Enter a valid date' });
		await checkEvent(t, input.eventId);
		const out = { frozen: 0, givenAway: 0, tossed: 0 };
		for (const e of input.entries ?? []) {
			if (e.outcome === 'stock') continue;
			if (!(isInt(e.qty) && e.qty >= 1)) throw new ValidationError({ qty: QTY_ERROR });
			const base = { productId: e.productId, qty: e.qty, occurredAt: input.occurredAt };
			if (e.outcome === 'frozen') {
				await freeze(t, { ...base, userId: input.userId });
				// Freezing more than is fresh takes fresh below zero.
				await flagIfShort(t, e.productId, input.occurredAt);
				out.frozen += e.qty;
				continue;
			}
			const reason = e.reason?.trim();
			if (e.outcome === 'tossed' && !reason)
				throw new ValidationError({ reason: 'Choose why it was tossed' });
			await insertProductWriteOff(t, {
				...base,
				id: newId('leftover-write-off'),
				kind: e.outcome,
				eventId: input.eventId,
				reason: reason || 'Leftover',
				userId: input.userId,
				freshOnly: true
			});
			if (e.outcome === 'tossed') out.tossed += e.qty;
			else out.givenAway += e.qty;
		}
		await t
			.insert(clientSubmissions)
			.values({ id, kind: 'leftovers', result: JSON.stringify(out), createdAt: clock() })
			.run();
		return out;
	});
}

/** Voids a write-off and its stock row, then recomputes the product. */
export async function voidWriteOff(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<void> {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Enter a reason' });
	await withTransaction(db, async (t) => {
		const row = await t.select().from(writeOffs).where(eq(writeOffs.id, id)).get();
		if (!row) throw new ValidationError({ writeOff: 'Write-off not found' });
		if (row.voidedAt !== null) throw new ValidationError({ writeOff: 'This is already voided' });
		await t
			.update(writeOffs)
			.set({ voidedAt: now, voidReason: why })
			.where(eq(writeOffs.id, id))
			.run();
		await voidProductMovementsFor(t, 'writeOff', [id], why, now);
		if (row.productId) await recomputeProduct(t, row.productId);
	});
}

/**
 * Undo right after a giveaway: voids each of its write-offs with the reason `Undone`, all or
 * none. Only giveaways undone within `windowMs`, timed from `at` (the device's tap time) when
 * given; past that they are voided from the product page.
 */
export async function undoGiveaway(
	db: CoreDb,
	ids: string[],
	now: number,
	windowMs: number,
	at?: number
): Promise<number> {
	if (ids.length === 0) throw new ValidationError({ writeOff: 'Giveaway not found' });
	return await withTransaction(db, async (t) => {
		for (const id of ids) {
			const row = await t.select().from(writeOffs).where(eq(writeOffs.id, id)).get();
			if (!row || row.kind !== 'given_away')
				throw new ValidationError({ writeOff: 'Giveaway not found' });
			if (row.voidedAt !== null) throw new ValidationError({ writeOff: 'Already undone' });
			if (undoElapsed(at, row.occurredAt, row.createdAt, now) > windowMs)
				throw new ValidationError({
					writeOff: 'Too late to undo here - void it from the product page'
				});
		}
		for (const id of ids) await voidWriteOff(t, id, 'Undone', now);
		return ids.length;
	});
}
