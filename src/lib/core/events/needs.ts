import { and, gte, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events } from '../db/schema';
import { outlineNeeds } from '../orders/needs';
import { productPackaging } from '../products/packing';
import { recipeOutline } from '../recipes/outline';
import type { EventRow } from './events';
import { eventPlan, type EventPlan } from './plan';

// What an event's menu still needs bought: the ingredients for the batches its Plan says to make,
// and the packaging for every pack it is short. Open orders already take their share in the Plan.

/** Events dated today or later that are not archived, soonest first. */
export async function upcomingEvents(db: CoreDb, today: string): Promise<EventRow[]> {
	return (
		await db
			.select()
			.from(events)
			.where(and(gte(events.date, today), isNull(events.archivedAt)))
			.all()
	).sort(
		(a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '')
	);
}

export type UpcomingPlan = { event: EventRow; plan: EventPlan };

/**
 * Upcoming events soonest first, each planned against the stock the earlier ones leave: the
 * packaged and made packs their menus bring, and the made supplies they plan. `madeElsewhere` is
 * passed to every plan; `until` stops after that event.
 */
export async function planUpcoming(
	db: CoreDb,
	today: string,
	opts: { madeElsewhere?: Set<string>; until?: string } = {}
): Promise<UpcomingPlan[]> {
	const taken = new Map<string, { packaged: number; made: number }>();
	const suppliesTaken = new Map<string, number>();
	const out: UpcomingPlan[] = [];
	for (const event of await upcomingEvents(db, today)) {
		const plan = await eventPlan(db, event.id, {
			madeElsewhere: opts.madeElsewhere,
			taken,
			suppliesTaken
		});
		out.push({ event, plan });
		if (event.id === opts.until) break;
		for (const s of plan.plannedSupplies)
			suppliesTaken.set(s.itemId, (suppliesTaken.get(s.itemId) ?? 0) + s.qtyBase);
		for (const r of plan.rows) {
			const t = taken.get(r.productId) ?? { packaged: 0, made: 0 };
			t.packaged += Math.min(r.bring, r.packagedFree);
			t.made += plan.toMake.find((m) => m.productId === r.productId)?.pack?.packs ?? 0;
			taken.set(r.productId, t);
		}
	}
	return out;
}

/** Item id to the amount (in its base unit) the event's shortfall uses. */
export async function eventNeeds(db: CoreDb, eventId: string): Promise<Map<string, number>> {
	return await planNeeds(db, await eventPlan(db, eventId));
}

/** Item id to the amount (in its base unit) a worked-out plan's shortfall and planned supplies use. */
export async function planNeeds(db: CoreDb, plan: EventPlan): Promise<Map<string, number>> {
	const needs = new Map<string, number>();
	const add = (itemId: string, base: number) => needs.set(itemId, (needs.get(itemId) ?? 0) + base);
	for (const t of plan.toMake) {
		if (t.make) {
			const outline = await recipeOutline(db, t.make.recipeId, t.make.batches);
			if (outline)
				for (const [itemId, base] of outlineNeeds(outline.blocks).needs) add(itemId, base);
		}
		for (const p of await productPackaging(db, t.productId))
			if (p.perPackBase !== null) add(p.itemId, p.perPackBase * t.short);
	}
	// Supplies still only planned: bought ones to buy, made ones to make (the shopping list
	// turns a short made item into its recipe's ingredients).
	for (const s of plan.plannedSupplies) add(s.itemId, s.qtyBase);
	return needs;
}
