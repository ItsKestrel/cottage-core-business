import { and, gte, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events } from '../db/schema';
import { listProducts } from '../products/products';
import { stockByProduct } from '../products/stock';
import { listRecipes } from '../recipes/recipes';
import { listSavedDiscounts } from '../selling/setup';
import { getSettings } from '../settings';
import { todayYmd } from '../../dates';
import { listOrders, orderTitle } from './orders';

/**
 * What the New order steps need: the menu (every active product, for sale or not, sorted as on
 * the selling screen), active recipes, saved discounts, the tax setup and what is already due
 * on each day from today on. `exceptOrderId` leaves the order being edited out of the days.
 */
export async function stepsData(db: CoreDb, now: Date, exceptOrderId?: string) {
	const s = await getSettings(db);
	const today = todayYmd(s?.timezone ?? 'UTC', now);
	const stock = await stockByProduct(db);
	const due: Record<string, string[]> = {};
	const add = (date: string, text: string) => (due[date] ??= []).push(text);
	for (const o of await listOrders(db, { status: 'open', today }))
		if (o.id !== exceptOrderId && o.dueDate >= today) add(o.dueDate, orderTitle(o));
	for (const e of await db
		.select()
		.from(events)
		.where(and(isNull(events.archivedAt), gte(events.date, today)))
		.all())
		add(e.date, e.name);
	return {
		currency: s?.currency ?? 'USD',
		today,
		tax: { mode: s?.taxMode ?? 'off', rateBps: s?.taxRateBps ?? 0 },
		products: (await listProducts(db)).map((p) => ({
			id: p.id,
			name: p.name,
			priceCents: p.priceCents,
			taxable: p.taxable,
			fresh: stock.get(p.id)?.fresh ?? 0
		})),
		recipes: (await listRecipes(db)).map((r) => ({ id: r.id, name: r.name })),
		savedDiscounts: (await listSavedDiscounts(db)).map((d) => ({
			id: d.id,
			label: d.label,
			kind: d.kind,
			value: d.value
		})),
		dueByDate: due
	};
}

export type StepsData = Awaited<ReturnType<typeof stepsData>>;
