import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { creatorName, creatorNames } from '../../../../lib/core/users';
import { getSettings } from '../../../../lib/core/settings';
import { formatMoney, formatUnitPrice } from '../../../../lib/money';
import { lotAmountText } from '../../../../lib/lot-amount';
import { getSession, voidSession } from '../../../../lib/core/kitchen/make';
import { getItem } from '../../../../lib/core/inventory/items';
import { UNITS, formatQty, fromBase } from '../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';
import { mapSeq } from '../../../../lib/core/async';
import { runExclusive } from '../../../../lib/core/db/lock';

const LOCALE = 'en-US';

export const load: PageServerLoad = ({ params }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSession(db, params.id);
		if (!s) error(404, 'Session not found');
		const { currency, timezone } = (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC' };
		const { names } = await creatorNames(db);
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);
		const date = (ms: number) =>
			new Intl.DateTimeFormat(LOCALE, {
				timeZone: timezone,
				month: 'short',
				day: 'numeric',
				year: 'numeric'
			}).format(new Date(ms));
		const lineText = (l: (typeof s.lines)[number]) =>
			l.kind === 'extra'
				? (l.description ?? 'Extra')
				: l.kind === 'lot'
					? `${l.qty ?? ''} ${l.unit ?? ''} ${l.itemName ?? 'lot'}`.replace(/\s+/g, ' ').trim()
					: `${l.qty ?? ''} ${l.unit ?? ''} ${l.variantName ?? l.itemName ?? ''}`
							.replace(/\s+/g, ' ')
							.trim();
		/** A variant line: how much of its parent it took, or that another line of it did. */
		const tookText = async (l: (typeof s.lines)[number]) => {
			if (!l.variantName || l.qtyBase === null || !l.itemId) return null;
			if (!(l.qtyBase > 0)) return `shared with the other ${l.itemName} lines`;
			const parent = await getItem(db, l.itemId);
			if (!parent) return null;
			const n = formatQty(fromBase(l.qtyBase, parent.displayUnit, parent));
			return parent.dimension === 'count'
				? `took ${n} ${l.itemName}`
				: `took ${n} ${UNITS[parent.displayUnit].label} ${l.itemName}`;
		};
		return {
			session: {
				id: s.id,
				recipeId: s.recipeId,
				recipeName: s.recipeName,
				parentSessionId: s.parentSessionId,
				stageText: s.stopStageName ?? 'Finished',
				date: date(s.occurredAt),
				byName: creatorName(names, s.createdBy),
				costText: money(s.costCents),
				costIncomplete: s.costIncomplete,
				voided: s.voided,
				voidReason: s.voidReason,
				lines: await mapSeq(s.lines, async (l) => ({
					id: l.id,
					stage: l.stageName,
					kind: l.kind,
					text: lineText(l),
					took: await tookText(l),
					costText: l.costCents === null ? null : money(l.costCents)
				})),
				lots: s.lots.map((l) => ({
					id: l.id,
					itemId: l.itemId,
					itemName: l.itemName,
					madeText: lotAmountText(l.madeBase, l.unitLabel),
					status: l.status,
					costText:
						l.unitCostCents === null
							? null
							: `${formatUnitPrice(l.unitCostCents, currency, LOCALE)} per ${l.unitLabel}`
				})),
				children: s.children.map((c) => ({
					id: c.id,
					recipeName: c.recipeName,
					stageText: c.stopStageName ?? 'Finished',
					voided: c.voided
				}))
			}
		};
	});

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const reason = typeof data.get('reason') === 'string' ? (data.get('reason') as string) : '';
			try {
				await voidSession(getDb(), params.id, reason, Date.now());
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'void', fields: e.fields, values: { reason } });
				throw e;
			}
			return { action: 'void', ok: true };
		});
	}
};
