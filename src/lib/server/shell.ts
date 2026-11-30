import { inArray, sql } from 'drizzle-orm';
import type { AppDb } from './db';
import { orders } from './db/schema';
import { getSettings } from './settings';

export type ShellData = { businessName: string; displayName: string; openOrders: number };

/** Orders still to do: new, confirmed, prepping or ready. */
export function openOrderCount(db: AppDb): number {
	const row = db
		.select({ n: sql<number>`count(*)` })
		.from(orders)
		.where(inArray(orders.status, ['new', 'confirmed', 'prepping', 'ready']))
		.get();
	return row?.n ?? 0;
}

export function shellData(db: AppDb, displayName: string): ShellData {
	const s = getSettings(db);
	return {
		businessName: s?.businessName ?? 'My Business',
		displayName,
		openOrders: openOrderCount(db)
	};
}
