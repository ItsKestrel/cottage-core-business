import { and, asc, eq, gte, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	lots,
	makeSessionLines,
	makeSessions,
	orderExtras,
	orderLines,
	orders,
	packLines,
	packs,
	productMovements,
	recipes,
	saleLines,
	sales,
	stockMovements,
	writeOffs
} from '../db/schema';
import { avgCostAt, costKnown, isNoCost, recomputeItem } from '../inventory/ledger';
import { productAvgAt, recomputeProduct } from '../products/stock';
import { extrasCost } from '../orders/extras';
import type { CascadeResult } from '../../cascade-message';
import { someSeq } from '../async';

export type { CascadeResult } from '../../cascade-message';

/** A total this close to the old one hasn't changed. */
const SAME = 1e-6;

const moved = (a: number | null, b: number | null) =>
	a === null || b === null ? a !== b : Math.abs(a - b) > SAME;

type SessionLine = typeof makeSessionLines.$inferSelect;

/** What make-save marks incomplete from the lines alone: an unconverted or uncosted ingredient
 *  (a No cost item's 0 is a cost), or a lot with no cost. Uncosted extras are stored at 0 and
 *  can't be told apart here. */
const linesIncomplete = async (
	db: CoreDb,
	lines: SessionLine[],
	/** No cost as it was before a switch, for items whose switch just flipped. */
	noCostWas: ReadonlyMap<string, boolean> = new Map()
) =>
	await someSeq(
		lines,
		async (l) =>
			(l.kind === 'ingredient' &&
				(l.qtyBase === null ||
					!(noCostWas.has(l.itemId!)
						? (l.unitCostCents ?? 0) > 0 || noCostWas.get(l.itemId!)
						: await costKnown(db, l.itemId!, l.unitCostCents)))) ||
			(l.kind === 'lot' && l.unitCostCents === null)
	);

/** The stock rows that carry a lot's own unit cost (kit returns carry their make line's). */
const LOT_COST_TYPES = ['lot_in', 'lot_use', 'lot_adjust', 'lot_out', 'lot_return'] as const;

/**
 * Re-derives the costs fixed on live make sessions and packs dated on or after `from` that used
 * these items, after a purchase-like row was added, voided or backdated (spec 8). Runs inside the
 * caller's transaction. Prices and tax are never touched.
 *
 * A worklist over the cost DAG: ingredient lines re-cost at the item's average on the session's
 * date (their make and kit return rows follow); each touched session re-totals and restates its
 * output lots' unit cost (lot rows, write-offs and the made item follow); the session lot lines
 * and pack content lines that used a changed lot re-cost, sending their sessions round again;
 * last, packaging lines re-cost and touched packs re-total into their product movement and the
 * product's average. A lot's new cost also re-costs any later ingredient or packaging line of
 * its made item. It ends when nothing moves by more than 1e-6.
 *
 * `productChanges` names products whose own purchase rows (resale expense lines) were added or
 * voided, with the date of the earliest such row. After the products are recomputed, each product
 * whose pack or purchase rows changed re-costs its live sale lines and product write-offs dated on
 * or after its earliest changed row, at the product's average on the sale's date; touched sales
 * re-total. Picked-up orders' product lines re-cost the same way, at the average on the day they
 * were picked up, and their orders re-total. Prices charged and tax are never touched.
 *
 * Returns how many sessions, packs, sales and orders changed: total moved by more than 1e-6 cents, or cost
 * incomplete flipped. Rows are ordered by their stored timestamp, and re-derivation uses each
 * item's current cost window, as in Stage 5b.
 */
export async function cascadeCosts(
	db: CoreDb,
	itemIds: string[],
	from: number,
	productChanges: { productId: string; at: number }[] = [],
	/**
	 * Items whose No cost switch just flipped, with its old value. Every live line of theirs is
	 * re-totalled, even where the cost didn't move (an unpriced item is 0 either way), since
	 * whether that 0 counts as a cost did.
	 */
	noCostFlips: ReadonlyMap<string, boolean> = new Map()
): Promise<CascadeResult> {
	const ids = [...new Set(itemIds)];
	if (ids.length === 0 && productChanges.length === 0)
		return { sessions: 0, packs: 0, sales: 0, orders: 0 };
	return await withTransaction(db, async (t) => {
		const avg = new Map<string, number>();
		const avgAt = async (itemId: string, at: number) => {
			const key = `${itemId}@${at}`;
			if (!avg.has(key)) avg.set(key, await avgCostAt(t, itemId, at));
			return avg.get(key)!;
		};
		const forget = (itemId: string) => {
			for (const key of avg.keys()) if (key.startsWith(`${itemId}@`)) avg.delete(key);
		};

		/** Items to re-cost from a date (the earliest asked for). */
		const items = new Map<string, number>();
		const queueItem = (itemId: string, at: number) =>
			items.set(itemId, Math.min(items.get(itemId) ?? at, at));
		for (const id of ids) queueItem(id, from);

		const pendingSessions = new Set<string>();
		const pendingPacks = new Set<string>();
		/** Picked-up custom order lines that used a re-costed lot. */
		const pendingOrderLines = new Set<string>();
		const touchedOrders = new Set<string>();
		const changedSessions = new Set<string>();
		const changedPacks = new Set<string>();

		// An uncosted extra leaves no trace on its line, so a session's flag from extras is taken
		// from what it was before any of its lines changed.
		const extrasIncomplete = new Map<string, boolean>();
		const touchSession = async (sessionId: string) => {
			if (!extrasIncomplete.has(sessionId)) {
				const s = (await t
					.select()
					.from(makeSessions)
					.where(eq(makeSessions.id, sessionId))
					.get())!;
				const lines = await t
					.select()
					.from(makeSessionLines)
					.where(eq(makeSessionLines.sessionId, sessionId))
					.all();
				extrasIncomplete.set(
					sessionId,
					s.costIncomplete &&
						(!(await linesIncomplete(t, lines, noCostFlips)) ||
							lines.some((l) => l.kind === 'extra' && l.unitCostCents === 0))
				);
			}
			pendingSessions.add(sessionId);
		};

		// 1 and 2. Ingredient lines at the item's average on the session's date; their make and kit
		// return rows follow. Packaging lines likewise on the pack's date.
		const recostItem = async (itemId: string, since: number) => {
			const rows = await t
				.select({ line: makeSessionLines, at: makeSessions.occurredAt })
				.from(makeSessionLines)
				.innerJoin(makeSessions, eq(makeSessions.id, makeSessionLines.sessionId))
				.where(
					and(
						eq(makeSessionLines.itemId, itemId),
						eq(makeSessionLines.kind, 'ingredient'),
						isNull(makeSessions.voidedAt),
						gte(makeSessions.occurredAt, since)
					)
				)
				.all();
			for (const { line, at } of rows) {
				const unit = await avgAt(itemId, at);
				const cost = line.qtyBase === null ? 0 : line.qtyBase * unit;
				if (noCostFlips.has(itemId)) await touchSession(line.sessionId);
				if (!moved(line.unitCostCents, unit) && !moved(line.costCents, cost)) continue;
				await touchSession(line.sessionId);
				await t
					.update(makeSessionLines)
					.set({ unitCostCents: unit, costCents: cost })
					.where(eq(makeSessionLines.id, line.id))
					.run();
				await t
					.update(stockMovements)
					.set({ unitCostCents: unit })
					.where(
						and(
							eq(stockMovements.makeLineId, line.id),
							inArray(stockMovements.type, ['make', 'kit_return'])
						)
					)
					.run();
			}

			const packRows = await t
				.select({ line: packLines, at: packs.occurredAt })
				.from(packLines)
				.innerJoin(packs, eq(packs.id, packLines.packId))
				.where(
					and(
						eq(packLines.itemId, itemId),
						eq(packLines.kind, 'packaging'),
						isNull(packs.voidedAt),
						gte(packs.occurredAt, since)
					)
				)
				.all();
			for (const { line, at } of packRows) {
				const unit = await avgAt(itemId, at);
				const cost = line.qtyBase === null ? null : line.qtyBase * unit;
				if (noCostFlips.has(itemId)) pendingPacks.add(line.packId);
				if (!moved(line.unitCostCents, unit) && !moved(line.costCents, cost)) continue;
				pendingPacks.add(line.packId);
				await t
					.update(packLines)
					.set({ unitCostCents: unit, costCents: cost })
					.where(eq(packLines.id, line.id))
					.run();
				await t
					.update(stockMovements)
					.set({ unitCostCents: unit })
					.where(and(eq(stockMovements.packLineId, line.id), eq(stockMovements.type, 'pack')))
					.run();
			}
		};

		// 4. A lot's new unit cost: its own rows, write-offs and made item, then what used it.
		const recostLot = async (lot: typeof lots.$inferSelect, unit: number | null) => {
			await t.update(lots).set({ unitCostCents: unit }).where(eq(lots.id, lot.id)).run();
			await t
				.update(stockMovements)
				.set({ unitCostCents: unit })
				.where(
					and(eq(stockMovements.lotId, lot.id), inArray(stockMovements.type, [...LOT_COST_TYPES]))
				)
				.run();
			// As writeOffLot: the base amount written off times the lot's unit cost.
			for (const w of await t
				.select()
				.from(writeOffs)
				.where(and(eq(writeOffs.lotId, lot.id), isNull(writeOffs.voidedAt)))
				.all())
				await t
					.update(writeOffs)
					.set({ costCents: w.qty * (unit ?? 0) })
					.where(eq(writeOffs.id, w.id))
					.run();
			await recomputeItem(t, lot.itemId);
			forget(lot.itemId);
			queueItem(lot.itemId, lot.occurredAt);

			const uses = await t
				.select({ line: makeSessionLines })
				.from(makeSessionLines)
				.innerJoin(makeSessions, eq(makeSessions.id, makeSessionLines.sessionId))
				.where(
					and(
						eq(makeSessionLines.lotId, lot.id),
						eq(makeSessionLines.kind, 'lot'),
						isNull(makeSessions.voidedAt)
					)
				)
				.all();
			for (const { line } of uses) {
				await touchSession(line.sessionId);
				await t
					.update(makeSessionLines)
					.set({ unitCostCents: unit, costCents: unit === null ? 0 : (line.qtyBase ?? 0) * unit })
					.where(eq(makeSessionLines.id, line.id))
					.run();
			}
			const packed = await t
				.select({ line: packLines })
				.from(packLines)
				.innerJoin(packs, eq(packs.id, packLines.packId))
				.where(
					and(eq(packLines.lotId, lot.id), eq(packLines.kind, 'content'), isNull(packs.voidedAt))
				)
				.all();
			for (const r of await t
				.select({ id: stockMovements.orderLineId })
				.from(stockMovements)
				.where(
					and(
						eq(stockMovements.lotId, lot.id),
						eq(stockMovements.type, 'lot_use'),
						isNotNull(stockMovements.orderLineId),
						isNull(stockMovements.voidedAt)
					)
				)
				.all())
				pendingOrderLines.add(r.id!);
			// A free extra taken from the lot: its order's total carries the extra's cost.
			for (const r of await t
				.select({ orderId: orderExtras.orderId })
				.from(stockMovements)
				.innerJoin(orderExtras, eq(orderExtras.id, stockMovements.orderExtraId))
				.where(
					and(
						eq(stockMovements.lotId, lot.id),
						inArray(stockMovements.type, ['lot_use', 'lot_return']),
						isNull(stockMovements.voidedAt)
					)
				)
				.all())
				touchedOrders.add(r.orderId);
			for (const { line } of packed) {
				pendingPacks.add(line.packId);
				await t
					.update(packLines)
					.set({
						unitCostCents: unit,
						costCents: unit === null ? null : (line.qtyBase ?? line.qty) * unit
					})
					.where(eq(packLines.id, line.id))
					.run();
			}
		};

		// 3. A session's total and flag, then its output lots at total / amount made.
		const recostSession = async (sessionId: string) => {
			const s = (await t.select().from(makeSessions).where(eq(makeSessions.id, sessionId)).get())!;
			const lines = await t
				.select()
				.from(makeSessionLines)
				.where(eq(makeSessionLines.sessionId, sessionId))
				.all();
			const costCents = lines.reduce((sum, l) => sum + (l.costCents ?? 0), 0);
			const costIncomplete =
				(await linesIncomplete(t, lines)) || extrasIncomplete.get(sessionId) === true;
			if (!moved(s.costCents, costCents) && s.costIncomplete === costIncomplete) return;
			changedSessions.add(sessionId);
			await t
				.update(makeSessions)
				.set({ costCents, costIncomplete })
				.where(eq(makeSessions.id, sessionId))
				.run();
			// Separate kit sets split the cost by their share of what was made: one unit cost.
			const output = await t.select().from(lots).where(eq(lots.sessionId, sessionId)).all();
			const made = output.reduce((sum, l) => sum + l.madeBase, 0);
			if (!(made > 0)) return;
			const unit = (await isNoCost(t, output[0].itemId)) ? 0 : costCents / made;
			for (const lot of output) if (moved(lot.unitCostCents, unit)) await recostLot(lot, unit);
		};

		// Sessions in date order, so a child settles before the parent that used its lot.
		const nextSession = async (): Promise<string> => {
			const rows = await t
				.select({ id: makeSessions.id })
				.from(makeSessions)
				.where(inArray(makeSessions.id, [...pendingSessions]))
				.orderBy(asc(makeSessions.occurredAt), asc(makeSessions.createdAt), asc(makeSessions.id))
				.all();
			return rows[0].id;
		};

		while (items.size || pendingSessions.size) {
			if (items.size) {
				const [itemId, since] = items.entries().next().value!;
				items.delete(itemId);
				await recostItem(itemId, since);
				continue;
			}
			const sessionId = await nextSession();
			pendingSessions.delete(sessionId);
			await recostSession(sessionId);
		}

		// 4b. Picked-up custom lines re-total from the lots they used, as pickup costed them: complete
		// only when the lots covered the line and all had a cost.
		for (const lineId of pendingOrderLines) {
			const row = await t
				.select({ line: orderLines, status: orders.status })
				.from(orderLines)
				.innerJoin(orders, eq(orders.id, orderLines.orderId))
				.where(eq(orderLines.id, lineId))
				.get();
			if (!row || row.status !== 'picked_up') continue;
			const { line } = row;
			const uses = await t
				.select({ qty: stockMovements.qtyBase, unit: stockMovements.unitCostCents, lot: lots })
				.from(stockMovements)
				.innerJoin(lots, eq(lots.id, stockMovements.lotId))
				.where(
					and(
						eq(stockMovements.orderLineId, lineId),
						eq(stockMovements.type, 'lot_use'),
						isNull(stockMovements.voidedAt)
					)
				)
				.all();
			const yieldCount = line.recipeId
				? ((
						await t
							.select({ y: recipes.yieldCount })
							.from(recipes)
							.where(eq(recipes.id, line.recipeId))
							.get()
					)?.y ?? 0)
				: 0;
			const cost = uses.reduce((sum, u) => sum + -u.qty * (u.unit ?? 0), 0);
			const batches = uses.reduce(
				(sum, u) => sum + (u.lot.basePerBatch > 0 ? -u.qty / u.lot.basePerBatch : 0),
				0
			);
			const covered = yieldCount > 0 && batches >= line.qty / yieldCount - SAME;
			const complete = uses.length > 0 && covered && uses.every((u) => u.unit !== null);
			const unit = complete ? cost / line.qty : null;
			if (!moved(line.unitCostCents, unit) && !moved(line.costCents, cost)) continue;
			touchedOrders.add(line.orderId);
			await t
				.update(orderLines)
				.set({ unitCostCents: unit, costCents: cost })
				.where(eq(orderLines.id, lineId))
				.run();
		}

		// 5. Pack totals, cost per pack, and the product's average.
		const productIds = new Set<string>();
		/** Each changed product with the earliest date of a changed pack or purchase row. */
		const productSince = new Map<string, number>();
		const queueProduct = (productId: string, at: number) =>
			productSince.set(productId, Math.min(productSince.get(productId) ?? at, at));
		for (const c of productChanges) {
			queueProduct(c.productId, c.at);
			productIds.add(c.productId);
		}
		for (const packId of pendingPacks) {
			const p = (await t.select().from(packs).where(eq(packs.id, packId)).get())!;
			const lines = await t.select().from(packLines).where(eq(packLines.packId, packId)).all();
			const costCents = lines.reduce((sum, l) => sum + (l.costCents ?? 0), 0);
			const costIncomplete = await someSeq(
				lines,
				async (l) =>
					l.costCents === null ||
					(l.kind === 'packaging' && !(await costKnown(t, l.itemId!, l.unitCostCents)))
			);
			if (!moved(p.costCents, costCents) && p.costIncomplete === costIncomplete) continue;
			changedPacks.add(packId);
			const perPackCents = costCents / p.packs;
			await t
				.update(packs)
				.set({ costCents, perPackCents, costIncomplete })
				.where(eq(packs.id, packId))
				.run();
			await t
				.update(productMovements)
				.set({ unitCostCents: perPackCents })
				.where(
					and(
						eq(productMovements.packId, packId),
						eq(productMovements.type, 'pack'),
						isNull(productMovements.voidedAt)
					)
				)
				.run();
			productIds.add(p.productId);
			queueProduct(p.productId, p.occurredAt);
		}
		for (const productId of productIds) await recomputeProduct(t, productId);

		// 6. Sale lines, picked-up order lines and product write-offs at the product's average on
		// their own date.
		const touchedSales = new Set<string>();
		for (const [productId, since] of productSince) {
			const lineRows = await t
				.select({ line: saleLines, at: sales.occurredAt })
				.from(saleLines)
				.innerJoin(sales, eq(sales.id, saleLines.saleId))
				.where(
					and(
						eq(saleLines.productId, productId),
						eq(saleLines.kind, 'product'),
						isNull(sales.voidedAt),
						gte(sales.occurredAt, since)
					)
				)
				.all();
			for (const { line, at } of lineRows) {
				const avgNow = await productAvgAt(t, productId, at);
				const unit = avgNow > 0 ? avgNow : null;
				const cost = unit === null ? 0 : line.qty * unit;
				if (!moved(line.unitCostCents, unit) && !moved(line.costCents, cost)) continue;
				touchedSales.add(line.saleId);
				await t
					.update(saleLines)
					.set({ unitCostCents: unit, costCents: cost })
					.where(eq(saleLines.id, line.id))
					.run();
				await t
					.update(productMovements)
					.set({ unitCostCents: unit })
					.where(and(eq(productMovements.saleLineId, line.id), isNull(productMovements.voidedAt)))
					.run();
			}
			const orderRows = await t
				.select({ line: orderLines, at: orders.pickedUpAt })
				.from(orderLines)
				.innerJoin(orders, eq(orders.id, orderLines.orderId))
				.where(
					and(
						eq(orderLines.productId, productId),
						eq(orderLines.kind, 'product'),
						eq(orders.status, 'picked_up'),
						gte(orders.pickedUpAt, since)
					)
				)
				.all();
			for (const { line, at } of orderRows) {
				if (at === null) continue;
				const avgNow = await productAvgAt(t, productId, at);
				const unit = avgNow > 0 ? avgNow : null;
				const cost = unit === null ? 0 : line.qty * unit;
				if (!moved(line.unitCostCents, unit) && !moved(line.costCents, cost)) continue;
				touchedOrders.add(line.orderId);
				await t
					.update(orderLines)
					.set({ unitCostCents: unit, costCents: cost })
					.where(eq(orderLines.id, line.id))
					.run();
				await t
					.update(productMovements)
					.set({ unitCostCents: unit })
					.where(and(eq(productMovements.orderLineId, line.id), isNull(productMovements.voidedAt)))
					.run();
			}
			const offs = await t
				.select()
				.from(writeOffs)
				.where(
					and(
						eq(writeOffs.subject, 'product'),
						eq(writeOffs.productId, productId),
						isNull(writeOffs.voidedAt),
						gte(writeOffs.occurredAt, since)
					)
				)
				.all();
			for (const w of offs) {
				const avgNow = await productAvgAt(t, productId, w.occurredAt);
				const cost = w.qty * avgNow;
				if (!moved(w.costCents, cost)) continue;
				await t.update(writeOffs).set({ costCents: cost }).where(eq(writeOffs.id, w.id)).run();
				await t
					.update(productMovements)
					.set({ unitCostCents: avgNow > 0 ? avgNow : null })
					.where(and(eq(productMovements.writeOffId, w.id), isNull(productMovements.voidedAt)))
					.run();
			}
		}
		let changedSales = 0;
		for (const saleId of touchedSales) {
			const s = (await t.select().from(sales).where(eq(sales.id, saleId)).get())!;
			const lines = await t.select().from(saleLines).where(eq(saleLines.saleId, saleId)).all();
			const costCents = lines.reduce((sum, l) => sum + l.costCents, 0);
			const costIncomplete = lines.some((l) => l.kind === 'product' && l.unitCostCents === null);
			// Like a pack: a cost-incomplete flip is a change even when the total holds.
			if (moved(s.costCents, costCents) || s.costIncomplete !== costIncomplete) changedSales++;
			await t.update(sales).set({ costCents, costIncomplete }).where(eq(sales.id, saleId)).run();
		}

		let changedOrders = 0;
		for (const orderId of touchedOrders) {
			const o = (await t.select().from(orders).where(eq(orders.id, orderId)).get())!;
			const lines = await t.select().from(orderLines).where(eq(orderLines.orderId, orderId)).all();
			// Free extras: read back from their stock rows (made ones re-costed above).
			const extras = await extrasCost(t, orderId);
			const costCents = lines.reduce((sum, l) => sum + l.costCents, 0) + extras.costCents;
			const costIncomplete = lines.some((l) => l.unitCostCents === null) || !extras.complete;
			if (moved(o.costCents, costCents) || o.costIncomplete !== costIncomplete) changedOrders++;
			await t.update(orders).set({ costCents, costIncomplete }).where(eq(orders.id, orderId)).run();
		}

		return {
			sessions: changedSessions.size,
			packs: changedPacks.size,
			sales: changedSales,
			orders: changedOrders
		};
	});
}
