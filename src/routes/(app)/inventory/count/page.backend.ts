import { fail } from '@sveltejs/kit';
import { ValidationError } from '../../../../lib/core/errors';
import { getSettings } from '../../../../lib/core/settings';
import { num, parseOccurredAt, str } from '../../../../lib/core/inventory/form';
import { barcodeMap } from '../../../../lib/core/inventory/barcodes';
import { listItems, type ItemKind } from '../../../../lib/core/inventory/items';
import { onHandAt, recordCount } from '../../../../lib/core/inventory/ledger';
import { itemView } from '../../../../lib/core/inventory/present';
import { addStartingLot, NO_BATCH_SIZE, openLots } from '../../../../lib/core/kitchen/lots';
import { madeItemCost } from '../../../../lib/core/recipes/links';
import type { CoreDb } from '../../../../lib/core/db/types';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';
import { formatQty, fromBase, toBase } from '../../../../lib/units';
import { withTransaction } from '../../../../lib/core/db/transaction';
import { clock } from '../../../../lib/core/action-scope';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];
const MADE_BY_LOT = 'Made items are counted by lot';

/** Made items with an open lot: one number can't be split across lots. */
const withOpenLots = async (db: CoreDb) =>
	new Set((await openLots(db, { short: true })).map((l) => l.itemId));
const KIND_LABELS: Record<ItemKind, string> = {
	ingredient: 'Ingredients',
	packaging: 'Packaging',
	supply: 'Supplies',
	made: 'Made in-house'
};
const DEFAULT_REASON = 'Stock count';

async function settingsOrDefault(db: CoreDb) {
	return (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
const occurredAtFrom = async (db: CoreDb, dateStr: string) =>
	parseOccurredAt(dateStr, (await settingsOrDefault(db)).timezone);

export const load = async ({ db, url }: BackendEvent) => {
	const currency = (await settingsOrDefault(db)).currency;
	const k = url.searchParams.get('kind');
	const kind = KINDS.find((x) => x === k);
	const byLot = await withOpenLots(db);
	const rows = (await listItems(db, { kind, untracked: 'hide' })).map((item) => {
		const v = itemView(item, currency);
		return {
			id: item.id,
			name: item.name,
			kind: item.kind,
			byLot: byLot.has(item.id),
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
	const names = new Map((await listItems(db)).map((i) => [i.id, i.name]));
	const barcodes = (await barcodeMap(db)).flatMap((b) => {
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

export const actions = {
	save: async ({ db, user, formData: data }) => {
		const values = Object.fromEntries(
			[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
		);
		const fields: Record<string, string> = {};
		const counts: { itemId: string; actualBase: number; reason: string }[] = [];
		/** Made items with no lots: what's counted becomes their starting lot. */
		const starting: { itemId: string; amountBase: number; costCents: number | null }[] = [];
		const reason = str(data, 'reason') || DEFAULT_REASON;
		let occurredAt = clock();
		try {
			occurredAt = await occurredAtFrom(db, str(data, 'date'));
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(fields, e.fields);
		}
		const byLot = await withOpenLots(db);
		for (const item of await listItems(db, { untracked: 'hide' })) {
			const raw = str(data, `count:${item.id}`);
			if (raw === '') continue;
			if (item.kind === 'made' && byLot.has(item.id)) {
				fields[`count:${item.id}`] = MADE_BY_LOT;
				continue;
			}
			const n = num(raw);
			if (n === null || !Number.isFinite(n) || n < 0) {
				fields[`count:${item.id}`] = 'Enter a number';
				continue;
			}
			if (item.kind === 'made') {
				if (n === 0) continue;
				if (!(item.basePerBatch && item.basePerBatch > 0)) {
					fields[`count:${item.id}`] = NO_BATCH_SIZE;
					continue;
				}
				const amountBase = toBase(n, item.displayUnit, item);
				const cost = await madeItemCost(db, item.id);
				starting.push({
					itemId: item.id,
					amountBase,
					costCents: cost.incomplete ? null : cost.centsPerBase * amountBase
				});
				continue;
			}
			// Typing back the expected amount as shown (rounded) is not a change.
			const expected = await onHandAt(db, item.id, occurredAt);
			const same = formatQty(n) === formatQty(fromBase(expected, item.displayUnit, item));
			counts.push({
				itemId: item.id,
				actualBase: same ? expected : toBase(n, item.displayUnit, item),
				reason
			});
		}
		if (Object.keys(fields).length) return fail(400, { action: 'save', fields, values });
		try {
			const userId = user?.id ?? null;
			// One transaction: an error anywhere saves no lot and no count.
			const adjusted = await withTransaction(db, async (t) => {
				for (const s of starting)
					await addStartingLot(t, { ...s, location: 'fridge', occurredAt, userId });
				return starting.length + (await recordCount(t, { occurredAt, userId, counts })).adjusted;
			});
			return { adjusted };
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: 'save', fields: e.fields, values });
			throw e;
		}
	}
} satisfies BackendActions;
