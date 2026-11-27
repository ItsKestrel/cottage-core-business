import { getDb } from '../../../lib/server/db';
import { listItems, type ItemKind } from '../../../lib/server/inventory/items';
import { itemView } from '../../../lib/server/inventory/present';
import { getSettings } from '../../../lib/server/settings';
import type { PageServerLoad } from './$types';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const currency = getSettings(db)?.currency ?? 'USD';
	const q = url.searchParams.get('q')?.trim() ?? '';
	const k = url.searchParams.get('kind');
	const archived = url.searchParams.get('archived') === '1';
	// The Archived view is its own tab, so the kind filter does not apply there.
	const kind = archived ? undefined : KINDS.find((x) => x === k);
	const items = listItems(db, { kind, search: q, archivedOnly: archived }).map((i) =>
		itemView(i, currency)
	);
	const m = /^(\d+),(\d+)$/.exec(url.searchParams.get('imported') ?? '');
	const imported = m ? `Imported: ${m[1]} new, ${m[2]} updated.` : null;
	return {
		items,
		q,
		kind: kind ?? null,
		archived,
		hasAny: archived || items.length > 0 || !!q || !!kind,
		imported
	};
};
