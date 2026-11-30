import { eq } from 'drizzle-orm';
import type { AppDb } from './db';
import { orders, recipes } from './db/schema';
import { orderTitle } from './orders/orders';

const FIXED: Record<string, string> = {
	'/': 'Home',
	'/calendar': 'Calendar',
	'/orders': 'Orders',
	'/package': 'Package',
	'/make': 'Make'
};

/** What a Back link to `path` reads: the recipe or order it points at, or the page's name. */
export function backLabel(db: AppDb, path: string): string {
	const clean = path.split(/[?#]/)[0];
	const fixed = FIXED[clean];
	if (fixed) return fixed;
	const m = /^\/(recipes|orders)\/([^/]+)$/.exec(clean);
	if (m) {
		if (m[1] === 'recipes') {
			const r = db.select({ name: recipes.name }).from(recipes).where(eq(recipes.id, m[2])).get();
			if (r) return r.name;
		} else {
			const o = db.select().from(orders).where(eq(orders.id, m[2])).get();
			if (o) return orderTitle(o);
		}
	}
	return 'Make';
}
