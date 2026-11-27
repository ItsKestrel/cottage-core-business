import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getSettings } from '../../../../lib/server/settings';
import { num, parseOccurredAt, str } from '../../../../lib/server/inventory/form';
import { barcodeMap } from '../../../../lib/server/inventory/barcodes';
import { listItems, type ItemKind } from '../../../../lib/server/inventory/items';
import { recordCount } from '../../../../lib/server/inventory/ledger';
import { itemView } from '../../../../lib/server/inventory/present';
import { formatQty, fromBase, toBase } from '../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply'];
const KIND_LABELS: Record<ItemKind, string> = {
	ingredient: 'Ingredients',
	packaging: 'Packaging',
	supply: 'Supplies',
	made: 'Made in-house'
};
const DEFAULT_REASON = 'Stock count';

function settingsOrDefault() {
	return getSettings(getDb()) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
const occurredAtFrom = (dateStr: string) => parseOccurredAt(dateStr, settingsOrDefault().timezone);

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const currency = settingsOrDefault().currency;
	const k = url.searchParams.get('kind');
	const kind = KINDS.find((x) => x === k);
	const rows = listItems(db, { kind }).map((item) => {
		const v = itemView(item, currency);
		return {
			id: item.id,
			name: item.name,
			kind: item.kind,
			unitLabel: v.unitLabel,
			expected: formatQty(fromBase(item.onHandBase, item.displayUnit, item))
		};
	});
	const groups = KINDS.map((g) => ({
		kind: g,
		label: KIND_LABELS[g],
		items: rows.filter((r) => r.kind === g)
	})).filter((g) => g.items.length > 0);
	// Codes for every active item, not just this tab, so a scan can say which tab holds it.
	const names = new Map(listItems(db).map((i) => [i.id, i.name]));
	const barcodes = barcodeMap(db).flatMap((b) => {
		const itemName = names.get(b.itemId);
		return itemName === undefined ? [] : [{ code: b.code, itemId: b.itemId, itemName }];
	});
	return {
		groups,
		kind: kind ?? null,
		defaultReason: DEFAULT_REASON,
		count: rows.length,
		barcodes
	};
};

export const actions: Actions = {
	save: async ({ request, locals }) => {
		const data = await request.formData();
		const db = getDb();
		const values = Object.fromEntries(
			[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
		);
		const fields: Record<string, string> = {};
		const counts: { itemId: string; actualBase: number; reason: string }[] = [];
		const reason = str(data, 'reason') || DEFAULT_REASON;
		for (const item of listItems(db)) {
			const raw = str(data, `count:${item.id}`);
			if (raw === '') continue;
			if (item.kind === 'made') {
				fields[`count:${item.id}`] = 'Made items are counted by lot';
				continue;
			}
			const n = num(raw);
			if (n === null || !Number.isFinite(n) || n < 0) {
				fields[`count:${item.id}`] = 'Enter a number';
				continue;
			}
			// Typing back the expected amount as shown (rounded) is not a change.
			if (formatQty(n) === formatQty(fromBase(item.onHandBase, item.displayUnit, item))) continue;
			counts.push({
				itemId: item.id,
				actualBase: toBase(n, item.displayUnit, item),
				reason
			});
		}
		let occurredAt = Date.now();
		try {
			occurredAt = occurredAtFrom(str(data, 'date'));
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(fields, e.fields);
		}
		if (Object.keys(fields).length) return fail(400, { action: 'save', fields, values });
		try {
			const { adjusted } = recordCount(db, {
				occurredAt,
				userId: locals.user?.id ?? null,
				counts
			});
			return { adjusted };
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: 'save', fields: e.fields, values });
			throw e;
		}
	}
};
