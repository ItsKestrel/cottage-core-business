import { inArray, sql } from 'drizzle-orm';
import type { Area } from '../areas';
import { navFor, type Nav } from '../nav';
import type { CoreDb } from './db/types';
import { orders } from './db/schema';
import { getSettings } from './settings';

export type ShellData = { businessName: string; displayName: string; openOrders: number; nav: Nav };

/** Orders still to do: new, confirmed, prepping or ready. */
export function openOrderCount(db: CoreDb): number {
	const row = db
		.select({ n: sql<number>`count(*)` })
		.from(orders)
		.where(inArray(orders.status, ['new', 'confirmed', 'prepping', 'ready']))
		.get();
	return row?.n ?? 0;
}

export function shellData(db: CoreDb, displayName: string, areas: readonly Area[]): ShellData {
	const s = getSettings(db);
	return {
		businessName: s?.businessName ?? 'My Business',
		displayName,
		openOrders: openOrderCount(db),
		nav: navFor(areas)
	};
}
