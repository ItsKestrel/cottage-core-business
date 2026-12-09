import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { getSettings } from '../../../../lib/core/settings';
import { num, parseOccurredAt, str } from '../../../../lib/core/inventory/form';
import { barcodeMap } from '../../../../lib/core/inventory/barcodes';
import { listItems, type ItemKind } from '../../../../lib/core/inventory/items';
import { recordCount } from '../../../../lib/core/inventory/ledger';
import { itemView } from '../../../../lib/core/inventory/present';
import { addStartingLot, NO_BATCH_SIZE, openLots } from '../../../../lib/core/kitchen/lots';
import { madeItemCost } from '../../../../lib/core/recipes/links';
import type { AppDb } from '../../../../lib/server/db';
import { formatQty, fromBase, toBase } from '../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';
import { withTransaction } from '../../../../lib/core/db/transaction';
import { runExclusive } from '../../../../lib/core/db/lock';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];
const MADE_BY_LOT = 'Made items are counted by lot';

/** Made items with an open lot: one number can't be split across lots. */
const withOpenLots = async (db: AppDb) => new Set((await openLots(db)).map((l) => l.itemId));
const KIND_LABELS: Record<ItemKind, string> = {
	ingredient: 'Ingredients',
	packaging: 'Packaging',
	supply: 'Supplies',
	made: 'Made in-house'
};
const DEFAULT_REASON = 'Stock count';

async function settingsOrDefault() {
	return (await getSettings(getDb())) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
const occurredAtFrom = async (dateStr: string) =>
	parseOccurredAt(dateStr, (await settingsOrDefault()).timezone);

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const currency = (await settingsOrDefault()).currency;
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
	});

export const actions: Actions = {
	save: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			const values = Object.fromEntries(
				[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
			);
			const fields: Record<string, string> = {};
			const counts: { itemId: string; actualBase: number; reason: string }[] = [];
			/** Made items with no lots: what's counted becomes their starting lot. */
			const starting: { itemId: string; amountBase: number; costCents: number | null }[] = [];
			const reason = str(data, 'reason') || DEFAULT_REASON;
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
				if (formatQty(n) === formatQty(fromBase(item.onHandBase, item.displayUnit, item))) continue;
				counts.push({
					itemId: item.id,
					actualBase: toBase(n, item.displayUnit, item),
					reason
				});
			}
			let occurredAt = Date.now();
			try {
				occurredAt = await occurredAtFrom(str(data, 'date'));
			} catch (e) {
				if (!(e instanceof ValidationError)) throw e;
				Object.assign(fields, e.fields);
			}
			if (Object.keys(fields).length) return fail(400, { action: 'save', fields, values });
			try {
				const userId = locals.user?.id ?? null;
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
		});
	}
};
