import { inArray, sql } from 'drizzle-orm';
import type { Area } from '../areas';
import { navFor, type Nav } from '../nav';
import type { CoreDb } from './db/types';
import { orders } from './db/schema';
import { getSettings } from './settings';

export type ShellData = { businessName: string; displayName: string; openOrders: number; nav: Nav };

/** Orders still to do: new, confirmed, prepping or ready. */
export async function openOrderCount(db: CoreDb): Promise<number> {
	const row = await db
		.select({ n: sql<number>`count(*)` })
		.from(orders)
		.where(inArray(orders.status, ['new', 'confirmed', 'prepping', 'ready']))
		.get();
	return row?.n ?? 0;
}

export async function shellData(
	db: CoreDb,
	displayName: string,
	areas: readonly Area[]
): Promise<ShellData> {
	const s = await getSettings(db);
	return {
		businessName: s?.businessName ?? 'My Business',
		displayName,
		openOrders: await openOrderCount(db),
		nav: navFor(areas)
	};
}
