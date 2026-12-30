import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { eventMenuLines, events, products, saleLines, sales } from '../db/schema';
import { ValidationError } from '../errors';
import type { EventRow } from './events';
import { newId } from '../action-scope';

export type MenuLine = {
	productId: string;
	name: string;
	qty: number;
	position: number;
	forSale: boolean;
	archived: boolean;
};

export async function menuLines(db: CoreDb, eventId: string): Promise<MenuLine[]> {
	return (
		await db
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
	).map(({ archivedAt, ...l }) => ({ ...l, archived: archivedAt !== null }));
}

/** Position order; only products that can still be sold. */
export async function menuProductIds(db: CoreDb, eventId: string): Promise<string[]> {
	return (await menuLines(db, eventId))
		.filter((l) => l.forSale && !l.archived)
		.map((l) => l.productId);
}

export async function setMenuQty(
	db: CoreDb,
	eventId: string,
	productId: string,
	qty: number
): Promise<void> {
	if (!Number.isInteger(qty) || qty < 0 || qty > 9999)
		throw new ValidationError({ qty: 'Enter 0 to 9999' });
	await withTransaction(db, async (t) => {
		const key = and(eq(eventMenuLines.eventId, eventId), eq(eventMenuLines.productId, productId));
		const existing = await t.select().from(eventMenuLines).where(key).get();
		if (existing) {
			if (qty === 0) await t.delete(eventMenuLines).where(key).run();
			else await t.update(eventMenuLines).set({ qty }).where(key).run();
			return;
		}
		if (qty === 0) return;
		const p = await t.select().from(products).where(eq(products.id, productId)).get();
		if (!p || p.archivedAt !== null || !p.forSale)
			throw new ValidationError({ product: 'Product not found' });
		const max = (await t
			.select({ m: sql<number>`coalesce(max(${eventMenuLines.position}), 0)` })
			.from(eventMenuLines)
			.where(eq(eventMenuLines.eventId, eventId))
			.get())!.m;
		await t
			.insert(eventMenuLines)
			.values({ id: newId('event-menu-line'), eventId, productId, position: max + 1, qty })
			.run();
	});
}

const nameKey = (s: string) => s.trim().toLowerCase();

/** The newest earlier, non-archived event with the same name. */
export async function lastSameName(
	db: CoreDb,
	eventId: string,
	opts: { withSales: boolean }
): Promise<EventRow | null> {
	const self = await db.select().from(events).where(eq(events.id, eventId)).get();
	if (!self) return null;
	const key = nameKey(self.name);
	const candidates = (
		await db
			.select()
			.from(events)
			.where(and(isNull(events.archivedAt), sql`${events.date} < ${self.date}`))
			.all()
	)
		.filter((e) => nameKey(e.name) === key)
		.sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
	for (const e of candidates) {
		if (!opts.withSales) return e;
		const hit = await db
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
export async function soldByProduct(db: CoreDb, eventId: string): Promise<Map<string, number>> {
	const rows = await db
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
export async function copyLastTime(
	db: CoreDb,
	eventId: string
): Promise<{ added: number; updated: number }> {
	const last = await lastSameName(db, eventId, { withSales: true });
	if (!last) return { added: 0, updated: 0 };
	const have = new Set((await menuLines(db, eventId)).map((l) => l.productId));
	let added = 0;
	let updated = 0;
	await withTransaction(db, async (t) => {
		for (const [productId, n] of await soldByProduct(t, last.id)) {
			const qty = Math.min(n, 9999);
			if (have.has(productId)) {
				await setMenuQty(t, eventId, productId, qty);
				updated++;
				continue;
			}
			const p = await t.select().from(products).where(eq(products.id, productId)).get();
			if (!p || p.archivedAt !== null || !p.forSale) continue;
			await setMenuQty(t, eventId, productId, qty);
			added++;
		}
	});
	return { added, updated };
}
