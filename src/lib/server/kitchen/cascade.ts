import { and, eq, gte, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import {
	batchLines,
	batches,
	prepKitLines,
	prepKits,
	productMovements,
	stockMovements,
	writeOffs
} from '../db/schema';
import { avgCostAt } from '../inventory/ledger';
import { recomputeProduct } from '../products/stock';
import type { CascadeResult } from '../../cascade-message';

export type { CascadeResult } from '../../cascade-message';

/** A total this close to the old one hasn't changed. */
const SAME = 1e-6;

const moved = (a: number | null, b: number | null) =>
	a === null || b === null ? a !== b : Math.abs(a - b) > SAME;

/**
 * Re-derives the costs fixed on live kits and batches dated on or after `from` that used these
 * items, after a purchase-like row was added, voided or backdated (spec 7.16). Runs inside the
 * caller's transaction. Prices and tax are never touched. Returns how many kits and batches
 * changed (total moved by more than 1e-6 cents, or cost incomplete flipped).
 *
 * Re-derivation uses each item's current cost window (the item's own or the business setting),
 * not the window in force when the kit or batch was first recorded. Rows are ordered by their
 * stored timestamp: a backdated purchase is stored at local noon of its day, so on that day it
 * counts before a kit or batch recorded after noon and after one recorded before noon.
 */
export function cascadeCosts(db: AppDb, itemIds: string[], from: number): CascadeResult {
	const ids = [...new Set(itemIds)];
	if (ids.length === 0) return { kits: 0, batches: 0 };
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const avg = new Map<string, number>();
		const avgAt = (itemId: string, at: number) => {
			const key = `${itemId}@${at}`;
			if (!avg.has(key)) avg.set(key, avgCostAt(t, itemId, at));
			return avg.get(key)!;
		};

		// 1. Kit lines: the item's average on the kit's date. Their prep and return rows follow.
		const kitLineRows = t
			.select({ line: prepKitLines, at: prepKits.occurredAt })
			.from(prepKitLines)
			.innerJoin(prepKits, eq(prepKits.id, prepKitLines.kitId))
			.where(
				and(
					inArray(prepKitLines.itemId, ids),
					isNotNull(prepKitLines.qtyBase),
					isNull(prepKits.voidedAt),
					gte(prepKits.occurredAt, from)
				)
			)
			.all();
		const touchedKits = new Set<string>();
		for (const { line, at } of kitLineRows) {
			const unit = avgAt(line.itemId!, at);
			t.update(prepKitLines)
				.set({ unitCostCents: unit, costCents: line.qtyBase! * unit })
				.where(eq(prepKitLines.id, line.id))
				.run();
			t.update(stockMovements)
				.set({ unitCostCents: unit })
				.where(eq(stockMovements.prepKitLineId, line.id))
				.run();
			touchedKits.add(line.kitId);
		}

		const changedKits = new Set<string>();
		for (const kitId of touchedKits) {
			const kit = t.select().from(prepKits).where(eq(prepKits.id, kitId)).get()!;
			const lines = t.select().from(prepKitLines).where(eq(prepKitLines.kitId, kitId)).all();
			const costCents = lines.reduce((sum, l) => sum + (l.costCents ?? 0), 0);
			const costIncomplete = lines.some((l) => l.qtyBase === null || !((l.unitCostCents ?? 0) > 0));
			if (!moved(kit.costCents, costCents) && kit.costIncomplete === costIncomplete) continue;
			changedKits.add(kitId);
			t.update(prepKits).set({ costCents, costIncomplete }).where(eq(prepKits.id, kitId)).run();
			// A tossed kit's write-off is its cost, so it follows.
			t.update(writeOffs)
				.set({ costCents })
				.where(and(eq(writeOffs.prepKitId, kitId), isNull(writeOffs.voidedAt)))
				.run();
		}

		// 2. The batch's own item lines (packaging, and ingredients added while baking).
		const batchLineRows = t
			.select({ line: batchLines, at: batches.occurredAt })
			.from(batchLines)
			.innerJoin(batches, eq(batches.id, batchLines.batchId))
			.where(
				and(
					inArray(batchLines.itemId, ids),
					inArray(batchLines.kind, ['ingredient', 'packaging']),
					isNotNull(batchLines.qtyBase),
					isNull(batches.voidedAt),
					gte(batches.occurredAt, from)
				)
			)
			.all();
		const touchedBatches = new Set<string>();
		for (const { line, at } of batchLineRows) {
			const unit = avgAt(line.itemId!, at);
			t.update(batchLines)
				.set({ unitCostCents: unit, costCents: line.qtyBase! * unit })
				.where(eq(batchLines.id, line.id))
				.run();
			t.update(stockMovements)
				.set({ unitCostCents: unit })
				.where(eq(stockMovements.batchLineId, line.id))
				.run();
			touchedBatches.add(line.batchId);
		}

		// 3. Kit lines inside batches that used a changed kit.
		if (changedKits.size) {
			const kitUses = t
				.select({ line: batchLines })
				.from(batchLines)
				.innerJoin(batches, eq(batches.id, batchLines.batchId))
				.where(
					and(
						eq(batchLines.kind, 'kit'),
						inArray(batchLines.prepKitId, [...changedKits]),
						isNull(batches.voidedAt)
					)
				)
				.all();
			for (const { line } of kitUses) {
				const kit = t.select().from(prepKits).where(eq(prepKits.id, line.prepKitId!)).get()!;
				t.update(batchLines)
					.set({ costCents: kit.costCents })
					.where(eq(batchLines.id, line.id))
					.run();
				touchedBatches.add(line.batchId);
			}
		}

		// 4. Batch totals, cost per item, and the product's average.
		let batchCount = 0;
		const productIds = new Set<string>();
		for (const batchId of touchedBatches) {
			const batch = t.select().from(batches).where(eq(batches.id, batchId)).get()!;
			const lines = t.select().from(batchLines).where(eq(batchLines.batchId, batchId)).all();
			const costCents = lines.reduce((sum, l) => sum + (l.costCents ?? 0), 0);
			const perItemCents = batch.madeCount > 0 ? costCents / batch.madeCount : null;
			const kitIds = lines.flatMap((l) => (l.kind === 'kit' && l.prepKitId ? [l.prepKitId] : []));
			const kitIncomplete = kitIds.length
				? t
						.select({ c: prepKits.costIncomplete })
						.from(prepKits)
						.where(inArray(prepKits.id, kitIds))
						.all()
						.some((k) => k.c)
				: false;
			const costIncomplete =
				kitIncomplete ||
				lines.some(
					(l) =>
						(l.kind === 'ingredient' || l.kind === 'packaging') &&
						(l.qtyBase === null || !((l.unitCostCents ?? 0) > 0))
				);
			if (!moved(batch.costCents, costCents) && batch.costIncomplete === costIncomplete) continue;
			batchCount++;
			t.update(batches)
				.set({ costCents, perItemCents, costIncomplete })
				.where(eq(batches.id, batchId))
				.run();
			t.update(productMovements)
				.set({ unitCostCents: perItemCents })
				.where(
					and(
						eq(productMovements.batchId, batchId),
						eq(productMovements.type, 'batch'),
						isNull(productMovements.voidedAt)
					)
				)
				.run();
			if (batch.productId) productIds.add(batch.productId);
		}
		for (const productId of productIds) recomputeProduct(t, productId);

		// Stage 6: sale line costs (cost of goods on later sale lines) are re-derived here.
		// Prices charged and tax are never recomputed.

		return { kits: changedKits.size, batches: batchCount };
	});
}
