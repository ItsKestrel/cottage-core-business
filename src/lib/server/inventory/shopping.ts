import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { makeSessions, orders, recipeStages } from '../db/schema';
import { orderNeeds } from '../orders/needs';
import { orderTitle } from '../orders/orders';
import { planNeeds, upcomingEvents } from '../events/needs';
import { eventPlan } from '../events/plan';
import { makeFor } from '../kitchen/make-for';
import { shortDay } from '../../order-text';
import { UNITS } from '../../units';
import { isBelowMinimum, listItems, listPackages, type Item, type ItemKind } from './items';

export type ShoppingLine = {
	item: Item;
	neededBase: number;
	suggestion: { packageLabel: string; count: number } | null;
};

export type LowLine = {
	item: Item;
	neededBase: number;
	action: 'buy' | 'make';
	recipeId: string | null;
	suggestion: ShoppingLine['suggestion'];
};

const KIND_ORDER: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];
// Guards against float noise (e.g. 10 / 5 = 2.0000000001) inflating the count.
const EPS = 1e-9;

/** The package (and how many) that covers `neededBase` with the least left over, or null with no sized packages. */
export function suggestPackage(
	db: AppDb,
	itemId: string,
	neededBase: number
): ShoppingLine['suggestion'] {
	let best: { label: string; count: number; total: number } | null = null;
	for (const p of listPackages(db, itemId)) {
		// A size waiting for re-entry is in the old measure.
		if (p.needsSize || !(p.sizeBase > 0)) continue;
		const count = Math.max(1, Math.ceil(neededBase / p.sizeBase - EPS));
		const total = count * p.sizeBase;
		if (
			!best ||
			total < best.total - EPS ||
			(Math.abs(total - best.total) <= EPS && count < best.count)
		)
			best = { label: p.label, count, total };
	}
	return best ? { packageLabel: best.label, count: best.count } : null;
}

/** Every item below its minimum: bought items to buy, made items to make. */
export function lowStock(db: AppDb): LowLine[] {
	const lines: LowLine[] = [];
	for (const item of listItems(db, { untracked: 'hide' })) {
		if (item.minimumBase === null || !isBelowMinimum(item.onHandBase, item.minimumBase)) continue;
		const neededBase = item.minimumBase - item.onHandBase;
		if (item.kind === 'made') {
			const recipeId = item.producingStageId
				? (db
						.select({ recipeId: recipeStages.recipeId })
						.from(recipeStages)
						.where(eq(recipeStages.id, item.producingStageId))
						.get()?.recipeId ?? null)
				: null;
			lines.push({ item, neededBase, action: 'make', recipeId, suggestion: null });
			continue;
		}
		const suggestion = suggestPackage(db, item.id, neededBase);
		lines.push({
			item,
			neededBase,
			action: 'buy',
			recipeId: null,
			suggestion
		});
	}
	// listItems is already sorted by name, and Array.sort is stable.
	return lines.sort((a, b) => KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind));
}

export function shoppingList(db: AppDb): ShoppingLine[] {
	return lowStock(db)
		.filter((l) => l.action === 'buy')
		.map(({ item, neededBase, suggestion }) => ({ item, neededBase, suggestion }));
}

export type PlannedShortfall = {
	itemId: string;
	itemName: string;
	shortBase: number;
	unitLabel: string;
	/** Titles of the confirmed orders that need it, e.g. "#12 Jane Doe". */
	orders: string[];
	/** Upcoming events whose menus need it, e.g. "Saturday Market Sat Dec 13". */
	events: string[];
};

/**
 * Items short for what is planned: orders not yet being made (Confirmed, or Prepping with no make
 * session saved for it; setting something aside also moves an order to Prepping, but what is left
 * to make still needs buying) and the menus of events from `today` on. Each item's need is summed
 * across them and compared once with what is on hand.
 */
export function plannedShortfalls(db: AppDb, today: string): PlannedShortfall[] {
	const byItem = new Map<string, { needed: number; orders: string[]; events: string[] }>();
	const entry = (itemId: string) => {
		const e = byItem.get(itemId) ?? { needed: 0, orders: [], events: [] };
		byItem.set(itemId, e);
		return e;
	};
	const confirmed = db
		.select()
		.from(orders)
		.where(inArray(orders.status, ['confirmed', 'prepping']))
		.orderBy(asc(orders.number))
		.all()
		.filter(
			(o) =>
				o.status === 'confirmed' ||
				!db
					.select({ id: makeSessions.id })
					.from(makeSessions)
					.where(
						and(
							eq(makeSessions.orderId, o.id),
							isNull(makeSessions.parentSessionId),
							isNull(makeSessions.voidedAt)
						)
					)
					.get()
		);
	for (const o of confirmed) {
		for (const n of orderNeeds(db, o.id).ingredients) {
			const e = entry(n.itemId);
			e.needed += n.neededBase;
			e.orders.push(orderTitle(o));
		}
	}
	// Orders above are made from scratch, so they take no packaged stock from the events. Events
	// go soonest first, each leaving what it brings out of the stock the later ones see.
	const madeElsewhere = new Set(confirmed.map((o) => o.id));
	const taken = new Map<string, { packaged: number; made: number }>();
	const suppliesTaken = new Map<string, number>();
	for (const ev of upcomingEvents(db, today)) {
		const plan = eventPlan(db, ev.id, { madeElsewhere, taken, suppliesTaken });
		for (const s of plan.plannedSupplies)
			suppliesTaken.set(s.itemId, (suppliesTaken.get(s.itemId) ?? 0) + s.qtyBase);
		for (const r of plan.rows) {
			const t = taken.get(r.productId) ?? { packaged: 0, made: 0 };
			t.packaged += Math.min(r.bring, r.packagedFree);
			t.made += plan.toMake.find((m) => m.productId === r.productId)?.pack?.packs ?? 0;
			taken.set(r.productId, t);
		}
		for (const [itemId, base] of planNeeds(db, plan)) {
			const e = entry(itemId);
			e.needed += base;
			e.events.push(`${ev.name} ${shortDay(ev.date)}`);
		}
	}
	const items = new Map(listItems(db, { includeArchived: true }).map((i) => [i.id, i]));
	// A made item is made, never bought: what it is short of becomes batches of its recipe, whose
	// ingredients join the list for the same orders and events. Each made item is worked out once.
	const expanded = new Set<string>();
	for (let again = true; again;) {
		again = false;
		for (const [itemId, e] of [...byItem]) {
			const item = items.get(itemId);
			if (!item || item.kind !== 'made' || item.untracked || expanded.has(itemId)) continue;
			expanded.add(itemId);
			const short = e.needed - item.onHandBase;
			if (!(short > EPS)) continue;
			const m = makeFor(db, itemId, short);
			if (!m) continue;
			for (const [id, base] of m.needs) {
				const x = entry(id);
				x.needed += base;
				for (const o of e.orders) if (!x.orders.includes(o)) x.orders.push(o);
				for (const v of e.events) if (!x.events.includes(v)) x.events.push(v);
				again = true;
			}
		}
	}
	return [...byItem]
		.flatMap(([itemId, e]) => {
			const item = items.get(itemId);
			if (!item || item.untracked || item.kind === 'made') return [];
			return [
				{
					itemId,
					itemName: item.name,
					shortBase: e.needed - item.onHandBase,
					unitLabel: UNITS[item.displayUnit].label,
					orders: e.orders,
					events: e.events
				}
			];
		})
		.filter((e) => e.shortBase > EPS)
		.sort((a, b) => a.itemName.localeCompare(b.itemName));
}

export type PlannedShoppingLine = PlannedShortfall & {
	/** What to buy: the planned shortfall plus its minimum, so the minimum is left afterwards. */
	buyBase: number;
	/** It has a minimum, and buying `buyBase` leaves it there once the plans are made. */
	alsoMinimum: boolean;
};

/**
 * The shopping page's lines. An item short for orders or events is listed once, with what needs
 * it, at the shortfall plus its minimum (if it has one); it leaves its below-minimum group.
 */
export function shoppingWithPlans(
	db: AppDb,
	today: string
): {
	lines: ShoppingLine[];
	forPlans: PlannedShoppingLine[];
} {
	const all = shoppingList(db);
	const shortfalls = plannedShortfalls(db, today);
	const minimums = new Map(
		shortfalls.length ? listItems(db).map((i) => [i.id, i.minimumBase] as const) : []
	);
	const forPlans = shortfalls.map((o) => {
		const minimum = minimums.get(o.itemId) ?? null;
		return {
			...o,
			buyBase: o.shortBase + (minimum ?? 0),
			alsoMinimum: minimum !== null && minimum > 0
		};
	});
	const forIds = new Set(forPlans.map((o) => o.itemId));
	return { lines: all.filter((l) => !forIds.has(l.item.id)), forPlans };
}
