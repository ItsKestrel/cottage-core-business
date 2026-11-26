import { getDb } from '../../../lib/server/db';
import { listBatches } from '../../../lib/server/kitchen/batches';
import { batchesText, dayText } from '../../../lib/server/kitchen/present';
import { getSettings } from '../../../lib/server/settings';
import { formatMoney } from '../../../lib/money';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const timeZone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const voided = url.searchParams.get('voided') === '1';
	return {
		voided,
		batches: listBatches(db, { includeVoided: voided }).map((b) => ({
			id: b.id,
			recipeName: b.recipeName,
			dateText: dayText(b.occurredAt, timeZone),
			batchesText: batchesText(b.batches),
			madeText: `made ${b.madeCount}`,
			frozenText: b.frozenCount > 0 ? `${b.frozenCount} frozen` : '',
			perItemText:
				b.perItemCents === null ? '-' : formatMoney(Math.round(b.perItemCents), currency, 'en-US'),
			costIncomplete: b.costIncomplete,
			kit: b.usedKits,
			voided: b.voided
		}))
	};
};
