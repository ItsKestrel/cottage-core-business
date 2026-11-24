import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getSettings } from '../../../../lib/server/settings';
import { num, str } from '../../../../lib/server/inventory/form';
import { listItems, type ItemKind } from '../../../../lib/server/inventory/items';
import { recordCount } from '../../../../lib/server/inventory/ledger';
import { itemView } from '../../../../lib/server/inventory/present';
import { businessDate, localNoonUtc } from '../../../../lib/dates';
import { formatQty, fromBase, toBase } from '../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply'];
const KIND_LABELS: Record<ItemKind, string> = {
	ingredient: 'Ingredients',
	packaging: 'Packaging',
	supply: 'Supplies'
};
const DEFAULT_REASON = 'Stock count';

function settingsOrDefault() {
	return getSettings(getDb()) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
function occurredAtFrom(dateStr: string): number {
	const now = Date.now();
	if (dateStr === '') return now;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
	if (!m) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const check = new Date(Date.UTC(y, mo - 1, d));
	if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d)
		throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const { timezone } = settingsOrDefault();
	const today = businessDate(new Date(now), timezone);
	if (today.year === y && today.month === mo && today.day === d) return now;
	return localNoonUtc(y, mo, d, timezone);
}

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
	return { groups, kind: kind ?? null, defaultReason: DEFAULT_REASON, count: rows.length };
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
			const n = num(raw);
			if (n === null || !Number.isFinite(n) || n < 0) {
				fields[`count:${item.id}`] = 'Enter a number';
				continue;
			}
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
