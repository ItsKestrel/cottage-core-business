import { getDb } from '../../../lib/server/db';
import { listItems, type ItemKind } from '../../../lib/core/inventory/items';
import { itemView } from '../../../lib/core/inventory/present';
import { getSettings } from '../../../lib/core/settings';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const currency = (await getSettings(db))?.currency ?? 'USD';
		const q = url.searchParams.get('q')?.trim() ?? '';
		const k = url.searchParams.get('kind');
		const archived = url.searchParams.get('archived') === '1';
		// The Archived view is its own tab, so the kind filter does not apply there.
		const kind = archived ? undefined : KINDS.find((x) => x === k);
		const showUntracked = url.searchParams.get('untracked') === '1';
		const filter = { kind, search: q, archivedOnly: archived };
		const items = (
			await listItems(db, { ...filter, untracked: showUntracked ? 'include' : 'hide' })
		).map((i) => itemView(i, currency));
		const untrackedCount = (await listItems(db, { ...filter, untracked: 'only' })).length;
		const m = /^(\d+),(\d+)$/.exec(url.searchParams.get('imported') ?? '');
		const imported = m ? `Imported: ${m[1]} new, ${m[2]} updated.` : null;
		return {
			items,
			q,
			kind: kind ?? null,
			archived,
			showUntracked,
			untrackedCount,
			hasAny: archived || items.length > 0 || !!q || !!kind || untrackedCount > 0,
			imported
		};
	});
