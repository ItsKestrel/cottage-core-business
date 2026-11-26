import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getBatch, voidBatch } from '../../../../lib/server/kitchen/batches';
import { batchesText, dayText } from '../../../../lib/server/kitchen/present';
import { getSettings } from '../../../../lib/server/settings';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const b = getBatch(db, params.id);
	if (!b) error(404, 'Batch not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (c: number) => formatMoney(Math.round(c), currency, 'en-US');
	return {
		saved: url.searchParams.get('saved') === '1',
		batch: {
			id: b.id,
			recipeId: b.recipeId,
			recipeName: b.recipeName,
			dateText: dayText(b.occurredAt, s?.timezone ?? 'UTC'),
			batchesText: batchesText(b.batches),
			madeText: `made ${b.madeCount}`,
			frozenText: `${b.frozenCount} frozen`,
			expectedText: `expected ${b.expectedYield}`,
			voided: b.voided,
			statusText: b.voided ? 'Voided' : 'Recorded',
			voidReason: b.voidReason,
			costText: money(b.costCents),
			perItemText: b.perItemCents === null ? '-' : money(b.perItemCents),
			costIncomplete: b.costIncomplete,
			warnings: b.warnings,
			product: b.product,
			addedText:
				b.product && b.madeCount > 0 ? `Added ${b.freshCount} fresh, ${b.frozenCount} frozen` : '',
			savedText: b.product
				? `Batch recorded - ${b.madeCount} ${b.product.name} (${b.frozenCount} frozen)`
				: 'Batch recorded',
			lines: b.lines.map((l) => ({
				id: l.id,
				kind: l.kind,
				name: l.name,
				amountText: l.amountText,
				costText: money(l.costCents),
				prepKitId: l.prepKitId,
				warning: l.warning
			}))
		}
	};
};

export const actions: Actions = {
	void: async ({ request, params }) => {
		const db = getDb();
		if (!getBatch(db, params.id)) error(404, 'Batch not found');
		const reason = String((await request.formData()).get('reason') ?? '');
		try {
			voidBatch(db, params.id, reason, Date.now());
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, reason });
			throw e;
		}
		redirect(303, `/batches/${params.id}`);
	}
};
