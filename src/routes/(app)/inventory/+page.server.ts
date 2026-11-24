import { getDb } from '../../../lib/server/db';
import { listItems, type ItemKind } from '../../../lib/server/inventory/items';
import { itemView } from '../../../lib/server/inventory/present';
import { getSettings } from '../../../lib/server/settings';
import type { PageServerLoad } from './$types';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply'];

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const currency = getSettings(db)?.currency ?? 'USD';
	const q = url.searchParams.get('q')?.trim() ?? '';
	const k = url.searchParams.get('kind');
	const kind = KINDS.find((x) => x === k);
	const items = listItems(db, { kind, search: q }).map((i) => itemView(i, currency));
	const m = /^(\d+),(\d+)$/.exec(url.searchParams.get('imported') ?? '');
	const imported = m ? `Imported: ${m[1]} new, ${m[2]} updated.` : null;
	return { items, q, kind: kind ?? null, hasAny: items.length > 0 || !!q || !!kind, imported };
};
