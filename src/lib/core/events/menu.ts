import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { eventMenuLines, events, products, saleLines, sales } from '../db/schema';
import { ValidationError } from '../errors';
import type { EventRow } from './events';

export type MenuLine = {
	productId: string;
	name: string;
	qty: number;
	position: number;
	forSale: boolean;
	archived: boolean;
};

export function menuLines(db: CoreDb, eventId: string): MenuLine[] {
	return db
		.select({
			productId: eventMenuLines.productId,
			name: products.name,
			qty: eventMenuLines.qty,
			position: eventMenuLines.position,
			forSale: products.forSale,
			archivedAt: products.archivedAt
		})
		.from(eventMenuLines)
		.innerJoin(products, eq(products.id, eventMenuLines.productId))
		.where(eq(eventMenuLines.eventId, eventId))
		.orderBy(asc(eventMenuLines.position))
		.all()
		.map(({ archivedAt, ...l }) => ({ ...l, archived: archivedAt !== null }));
}

/** Position order; only products that can still be sold. */
export function menuProductIds(db: CoreDb, eventId: string): string[] {
	return menuLines(db, eventId)
		.filter((l) => l.forSale && !l.archived)
		.map((l) => l.productId);
}

export function setMenuQty(db: CoreDb, eventId: string, productId: string, qty: number): void {
	if (!Number.isInteger(qty) || qty < 0 || qty > 9999)
		throw new ValidationError({ qty: 'Enter 0 to 9999' });
	withTransaction(db, async (t) => {
		const key = and(eq(eventMenuLines.eventId, eventId), eq(eventMenuLines.productId, productId));
		const existing = t.select().from(eventMenuLines).where(key).get();
		if (existing) {
			if (qty === 0) t.delete(eventMenuLines).where(key).run();
			else t.update(eventMenuLines).set({ qty }).where(key).run();
			return;
		}
		if (qty === 0) return;
		const p = t.select().from(products).where(eq(products.id, productId)).get();
		if (!p || p.archivedAt !== null || !p.forSale)
			throw new ValidationError({ product: 'Product not found' });
		const max = t
			.select({ m: sql<number>`coalesce(max(${eventMenuLines.position}), 0)` })
			.from(eventMenuLines)
			.where(eq(eventMenuLines.eventId, eventId))
			.get()!.m;
		t.insert(eventMenuLines)
			.values({ id: crypto.randomUUID(), eventId, productId, position: max + 1, qty })
			.run();
	});
}

const nameKey = (s: string) => s.trim().toLowerCase();

/** The newest earlier, non-archived event with the same name. */
export function lastSameName(
	db: CoreDb,
	eventId: string,
	opts: { withSales: boolean }
): EventRow | null {
	const self = db.select().from(events).where(eq(events.id, eventId)).get();
	if (!self) return null;
	const key = nameKey(self.name);
	const candidates = db
		.select()
		.from(events)
		.where(and(isNull(events.archivedAt), sql`${events.date} < ${self.date}`))
		.all()
		.filter((e) => nameKey(e.name) === key)
		.sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
	for (const e of candidates) {
		if (!opts.withSales) return e;
		const hit = db
			.select({ id: sales.id })
			.from(sales)
			.where(and(eq(sales.eventId, e.id), isNull(sales.voidedAt)))
			.limit(1)
			.get();
		if (hit) return e;
	}
	return null;
}

/** Product units sold at the event, voided sales and Other lines left out. */
export function soldByProduct(db: CoreDb, eventId: string): Map<string, number> {
	const rows = db
		.select({
			productId: saleLines.productId,
			n: sql<number>`sum(${saleLines.qty})`
		})
		.from(saleLines)
		.innerJoin(sales, eq(sales.id, saleLines.saleId))
		.where(and(eq(sales.eventId, eventId), isNull(sales.voidedAt), eq(saleLines.kind, 'product')))
		.groupBy(saleLines.productId)
		.all();
	const out = new Map<string, number>();
	for (const r of rows) if (r.productId) out.set(r.productId, r.n);
	return out;
}

/** Sets each product sold last time to its sold count; other lines stay. */
export function copyLastTime(db: CoreDb, eventId: string): { added: number; updated: number } {
	const last = lastSameName(db, eventId, { withSales: true });
	if (!last) return { added: 0, updated: 0 };
	const have = new Set(menuLines(db, eventId).map((l) => l.productId));
	let added = 0;
	let updated = 0;
	withTransaction(db, async (t) => {
		for (const [productId, n] of soldByProduct(t, last.id)) {
			const qty = Math.min(n, 9999);
			if (have.has(productId)) {
				setMenuQty(t, eventId, productId, qty);
				updated++;
				continue;
			}
			const p = t.select().from(products).where(eq(products.id, productId)).get();
			if (!p || p.archivedAt !== null || !p.forSale) continue;
			setMenuQty(t, eventId, productId, qty);
			added++;
		}
	});
	return { added, updated };
}
