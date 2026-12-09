import { dir, handler, str } from '../../../../lib/backend/action';
import { ValidationError } from '../../../../lib/core/errors';
import { discountText, parseDiscountText } from '../../../../lib/discount-text';
import {
	archiveSavedDiscount,
	listSavedDiscounts,
	moveSavedDiscount,
	restoreSavedDiscount,
	saveSavedDiscount
} from '../../../../lib/core/selling/setup';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db, url }: BackendEvent) => {
	const all = (await listSavedDiscounts(db, { includeArchived: true })).map((d) => ({
		id: d.id,
		name: d.label,
		detail: discountText(
			d.kind === 'percent' ? { kind: 'percent', bps: d.value } : { kind: 'amount', cents: d.value }
		),
		archived: d.archived
	}));
	const items = all.filter((d) => !d.archived);
	const want = url.searchParams.get('item');
	return {
		items,
		archived: all.filter((d) => d.archived),
		selected: items.find((d) => d.id === want)?.id ?? null,
		adding: url.searchParams.get('add') === '1'
	};
};

function discountInput(data: FormData) {
	const parsed = parseDiscountText(str(data, 'amount'));
	if (!parsed) throw new ValidationError({ amount: 'Enter an amount like 10% or $2.00' });
	return {
		id: str(data, 'id') || undefined,
		label: str(data, 'label'),
		kind: parsed.kind,
		value: parsed.kind === 'percent' ? parsed.bps : parsed.cents
	};
}

export const actions = {
	addDiscount: handler('addDiscount', async (data, { db }) => {
		await saveSavedDiscount(db, discountInput(data));
	}),
	editDiscount: handler('editDiscount', async (data, { db }) => {
		await saveSavedDiscount(db, discountInput(data));
	}),
	archiveDiscount: handler('archiveDiscount', async (data, { db }) => {
		await archiveSavedDiscount(db, str(data, 'id'));
	}),
	restoreDiscount: handler('restoreDiscount', async (data, { db }) => {
		await restoreSavedDiscount(db, str(data, 'id'));
	}),
	moveDiscount: handler('moveDiscount', async (data, { db }) => {
		await moveSavedDiscount(db, str(data, 'id'), dir(data));
	})
} satisfies BackendActions;
