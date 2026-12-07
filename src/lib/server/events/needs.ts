import { and, gte, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { events } from '../db/schema';
import { outlineLines } from '../orders/needs';
import { productPackaging } from '../products/packing';
import { recipeOutline } from '../recipes/outline';
import type { EventRow } from './events';
import { eventPlan, type EventPlan } from './plan';

// What an event's menu still needs bought: the ingredients for the batches its Plan says to make,
// and the packaging for every pack it is short. Open orders already take their share in the Plan.

/** Events dated today or later that are not archived, soonest first. */
export function upcomingEvents(db: AppDb, today: string): EventRow[] {
	return db
		.select()
		.from(events)
		.where(and(gte(events.date, today), isNull(events.archivedAt)))
		.all()
		.sort(
			(a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '')
		);
}

/** Item id to the amount (in its base unit) the event's shortfall uses. */
export function eventNeeds(db: AppDb, eventId: string): Map<string, number> {
	return planNeeds(db, eventPlan(db, eventId));
}

/** Item id to the amount (in its base unit) a worked-out plan's shortfall uses. */
export function planNeeds(db: AppDb, plan: EventPlan): Map<string, number> {
	const needs = new Map<string, number>();
	const add = (itemId: string, base: number) => needs.set(itemId, (needs.get(itemId) ?? 0) + base);
	for (const t of plan.toMake) {
		if (t.make) {
			const outline = recipeOutline(db, t.make.recipeId, t.make.batches);
			if (outline)
				for (const l of outlineLines(outline.blocks))
					if (l.qtyBase !== null) add(l.itemId, l.qtyBase);
		}
		for (const p of productPackaging(db, t.productId))
			if (p.perPackBase !== null) add(p.itemId, p.perPackBase * t.short);
	}
	return needs;
}
