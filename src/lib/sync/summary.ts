import { count, max } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { CoreDb } from '../core/db/types';
import {
	customers,
	events,
	expenses,
	items,
	makeSessions,
	orders,
	products,
	recipes,
	sales,
	stockMovements
} from '../core/db/schema';
import { getSettings } from '../core/settings';
import type { Summary } from './types';

/** What a person needs to recognise a business, on either side. */
export async function summaryOf(db: CoreDb): Promise<Summary> {
	const of = async (t: SQLiteTable & { createdAt: SQLiteColumn }) =>
		(await db
			.select({ n: count(), at: max(t.createdAt) })
			.from(t as typeof items)
			.get()) as { n: number; at: number | null };
	const all = {
		items: await of(items),
		recipes: await of(recipes),
		orders: await of(orders),
		sales: await of(sales),
		products: await of(products),
		customers: await of(customers),
		events: await of(events),
		expenses: await of(expenses),
		sessions: await of(makeSessions),
		movements: await of(stockMovements)
	};
	const times = Object.values(all).flatMap((t) => (t.at === null ? [] : [t.at]));
	return {
		businessName: (await getSettings(db))?.businessName ?? '',
		items: all.items.n,
		recipes: all.recipes.n,
		orders: all.orders.n,
		sales: all.sales.n,
		latestAt: times.length ? Math.max(...times) : null,
		empty: Object.values(all).every((t) => t.n === 0)
	};
}
