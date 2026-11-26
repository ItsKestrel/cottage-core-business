import { getDb } from '../../../lib/server/db';
import { listKits } from '../../../lib/server/kitchen/prep';
import { kitRow } from '../../../lib/server/kitchen/present';
import { getSettings } from '../../../lib/server/settings';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const done = url.searchParams.get('done') === '1';
	const prepped = Number(url.searchParams.get('prepped'));
	return {
		done,
		prepped: Number.isInteger(prepped) && prepped > 0 ? prepped : 0,
		kits: listKits(db, { status: done ? 'closed' : 'waiting' }).map((k) =>
			kitRow(k, s?.timezone ?? 'UTC', s?.currency ?? 'USD')
		)
	};
};
