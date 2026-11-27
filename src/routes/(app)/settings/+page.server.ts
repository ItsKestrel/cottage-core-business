import { fail } from '@sveltejs/kit';
import { getDb, type AppDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/server/errors';
import { recomputeAll } from '../../../lib/server/inventory/ledger';
import { getSettings, updateSettings } from '../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

const TAX_MODES = ['off', 'added', 'included'] as const;

export const load: PageServerLoad = () => ({
	settings: getSettings(getDb()),
	timeZones: Intl.supportedValuesOf('timeZone')
});

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		const minutes = str(data, 'autoLockMinutes').trim();
		const window = str(data, 'costWindow').trim();
		const margin = str(data, 'marginWarningPercent').trim();
		const baking = str(data, 'bakingLockMinutes').trim();
		const taxPct = str(data, 'taxRatePercent').trim();
		const values = {
			businessName: str(data, 'businessName'),
			currency: str(data, 'currency').trim().toUpperCase(),
			timezone: str(data, 'timezone'),
			autoLockMinutes: minutes === '' ? NaN : Number(minutes),
			barcodeLookup: data.get('barcodeLookup') === 'on',
			costWindow: !data.has('costWindow') ? undefined : window === '' ? NaN : Number(window),
			marginWarningPercent: !data.has('marginWarningPercent')
				? undefined
				: margin === ''
					? NaN
					: Number(margin),
			bakingLockMinutes: !data.has('bakingLockMinutes')
				? undefined
				: baking === ''
					? NaN
					: Number(baking),
			taxMode: TAX_MODES.find((m) => m === str(data, 'taxMode')),
			taxRateBps: !data.has('taxRatePercent')
				? undefined
				: taxPct === ''
					? 0
					: /^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(taxPct)
						? Math.round(Number(taxPct) * 100)
						: NaN
		};
		try {
			if (data.has('taxMode') && values.taxMode === undefined)
				throw new ValidationError({ taxMode: 'Tax mode must be off, added or included' });
			// One transaction, so a failed recompute leaves the old setting in place.
			getDb().transaction((tx) => {
				const db = tx as unknown as AppDb;
				const before = getSettings(db)?.costWindow;
				const after = updateSettings(db, values).costWindow;
				if (before !== after) recomputeAll(db);
			});
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		return { success: true };
	}
};
