import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	getKit,
	returnKit,
	tossKit,
	undoKitClose,
	voidKit
} from '../../../../lib/server/kitchen/prep';
import { STATUS_TEXT, batchesText, dayText } from '../../../../lib/server/kitchen/present';
import { getSettings } from '../../../../lib/server/settings';
import { formatMoney } from '../../../../lib/money';
import type { Action, Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const kit = getKit(db, params.id);
	if (!kit) error(404, 'Prep kit not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const timeZone = s?.timezone ?? 'UTC';
	const money = (c: number) => formatMoney(Math.round(c), currency, 'en-US');
	return {
		kit: {
			id: kit.id,
			recipeId: kit.recipeId,
			recipeName: kit.recipeName,
			batchesText:
				kit.combined && kit.batches > 1 ? `All ${kit.batches} batches` : batchesText(kit.batches),
			dateText: dayText(kit.occurredAt, timeZone),
			statusText: kit.voided ? 'Voided' : STATUS_TEXT[kit.status],
			voidReason: kit.voidReason,
			waiting: kit.status === 'waiting' && !kit.voided,
			/** Returned or tossed, not voided: a mistaken return or toss can be undone. */
			undo: kit.voided
				? null
				: kit.status === 'returned'
					? 'Undo return'
					: kit.status === 'tossed'
						? 'Undo toss'
						: null,
			costText: money(kit.costCents),
			costIncomplete: kit.costIncomplete,
			warnings: kit.warnings,
			containers: kit.containers.map((c) => ({
				heading: c.number === null ? c.name : `${c.number}: ${c.name}`,
				lines: c.lines.map((l) => ({
					id: l.id,
					text: `${l.amountText} ${l.unitLabel} ${l.itemName}`,
					costText: money(l.costCents)
				}))
			}))
		}
	};
};

type Name = 'return' | 'toss' | 'void' | 'undo';

function act(name: Name, run: (id: string, reason: string, userId: string | null) => void): Action {
	return async ({ request, params, locals }) => {
		if (!getKit(getDb(), params.id)) error(404, 'Prep kit not found');
		const reason = String((await request.formData()).get('reason') ?? '');
		try {
			run(params.id, reason, locals.user?.id ?? null);
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: name, fields: e.fields, reason });
			throw e;
		}
		// An undone return or toss stays on the kit, which is waiting again.
		redirect(303, name === 'undo' ? `/prep/${params.id}` : '/prep');
	};
}

export const actions: Actions = {
	return: act('return', (id, _reason, userId) =>
		returnKit(getDb(), id, { occurredAt: Date.now(), userId })
	),
	toss: act('toss', (id, reason, userId) =>
		tossKit(getDb(), id, { occurredAt: Date.now(), userId, reason })
	),
	void: act('void', (id, reason) => voidKit(getDb(), id, reason, Date.now())),
	undo: act('undo', (id, reason) => undoKitClose(getDb(), id, reason, Date.now()))
};
