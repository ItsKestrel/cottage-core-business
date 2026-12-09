import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/core/errors';
import { getSettings } from '../../../../../lib/core/settings';
import { getLot } from '../../../../../lib/core/kitchen/lots';
import { getPack, voidPack } from '../../../../../lib/core/products/packing';
import { formatMoney, formatUnitPrice } from '../../../../../lib/money';
import { lotAmountText } from '../../../../../lib/lot-amount';
import { UNITS, formatQty, type UnitId } from '../../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';
import { mapSeq } from '../../../../../lib/core/async';
import { runExclusive } from '../../../../../lib/core/db/lock';

const LOCALE = 'en-US';

// An owner page: a pack's lots, packaging and cost, and voiding it.
export const load: PageServerLoad = ({ params }) =>
	runExclusive(async () => {
		const db = getDb();
		const p = await getPack(db, params.id);
		if (!p) error(404, 'Pack not found');
		const { currency, timezone } = (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC' };
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);
		const date = new Intl.DateTimeFormat(LOCALE, {
			timeZone: timezone,
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		}).format(new Date(p.occurredAt));
		return {
			pack: {
				id: p.id,
				productId: p.productId,
				productName: p.productName,
				date,
				packedText: `Packed ${p.packs} - ${p.location === 'frozen' ? 'Frozen' : 'Fresh'}`,
				costText: money(p.costCents),
				perPackText: p.perPackCents === null ? null : formatUnitPrice(p.perPackCents, currency),
				costIncomplete: p.costIncomplete,
				voided: p.voided,
				voidReason: p.voidReason,
				lines: await mapSeq(p.lines, async (l) => {
					const lot = l.lotId ? await getLot(db, l.lotId) : null;
					const unit = UNITS[l.unit as UnitId]?.label ?? l.unit;
					return {
						id: l.id,
						kind: l.kind,
						href: lot ? `/inventory/${l.itemId}#lot-${lot.id}` : `/inventory/${l.itemId}`,
						text: lot
							? `${lotAmountText(l.qty, lot.unitLabel)} ${l.itemName}`
							: `${formatQty(l.qty)} ${unit} ${l.itemName}`,
						costText: l.costCents === null ? null : money(l.costCents)
					};
				})
			}
		};
	});

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const reason = typeof data.get('reason') === 'string' ? (data.get('reason') as string) : '';
			try {
				await voidPack(getDb(), params.id, reason, Date.now());
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'void', fields: e.fields, values: { reason } });
				throw e;
			}
			return { action: 'void', ok: true };
		});
	}
};
