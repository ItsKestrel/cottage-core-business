import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { creatorNames } from '../../../../lib/server/users';
import { getSettings } from '../../../../lib/server/settings';
import { formatMoney, formatUnitPrice } from '../../../../lib/money';
import { lotAmountText } from '../../../../lib/lot-amount';
import { getSession, voidSession } from '../../../../lib/server/kitchen/make';
import type { Actions, PageServerLoad } from './$types';

const LOCALE = 'en-US';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const s = getSession(db, params.id);
	if (!s) error(404, 'Session not found');
	const { currency, timezone } = getSettings(db) ?? { currency: 'USD', timezone: 'UTC' };
	const { names } = creatorNames(db);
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
				: `${l.qty ?? ''} ${l.unit ?? ''} ${l.itemName ?? ''}`.replace(/\s+/g, ' ').trim();
	return {
		session: {
			id: s.id,
			recipeId: s.recipeId,
			recipeName: s.recipeName,
			parentSessionId: s.parentSessionId,
			stageText: s.stopStageName ?? 'Finished',
			date: date(s.occurredAt),
			byName: (s.createdBy && names.get(s.createdBy)) || null,
			costText: money(s.costCents),
			costIncomplete: s.costIncomplete,
			voided: s.voided,
			voidReason: s.voidReason,
			lines: s.lines.map((l) => ({
				id: l.id,
				stage: l.stageName,
				kind: l.kind,
				text: lineText(l),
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
};

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		const reason = typeof data.get('reason') === 'string' ? (data.get('reason') as string) : '';
		try {
			voidSession(getDb(), params.id, reason, Date.now());
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: 'void', fields: e.fields, values: { reason } });
			throw e;
		}
		return { action: 'void', ok: true };
	}
};
