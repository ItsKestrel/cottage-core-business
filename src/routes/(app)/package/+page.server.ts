import { getDb } from '../../../lib/server/db';
import { timeZoneOf } from '../../../lib/server/kitchen/make-view';
import { packOptions } from '../../../lib/server/products/packing';
import { readyRow, takePackFlash } from '../../../lib/server/products/pack-view';
import type { PageServerLoad } from './$types';

// What's ready to package and what it packs into. No money, ever: every field is built here.
export const load: PageServerLoad = ({ cookies }) => {
	const db = getDb();
	const opts = packOptions(db);
	const timeZone = timeZoneOf(db);
	return {
		ready: opts.ready.map((r) => readyRow(db, r, timeZone)),
		products: opts.products.map((p) => ({ productId: p.productId, name: p.name, upTo: p.upTo })),
		packed: takePackFlash(cookies)
	};
};
