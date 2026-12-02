import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { discountText, parseDiscountText } from '../../../../lib/discount-text';
import {
	archiveSavedDiscount,
	listSavedDiscounts,
	moveSavedDiscount,
	restoreSavedDiscount,
	saveSavedDiscount
} from '../../../../lib/server/selling/setup';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const all = listSavedDiscounts(getDb(), { includeArchived: true }).map((d) => ({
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

/** Wraps an action: validation errors become fail(400, { action, id, fields, values }). */
function handler(action: string, fn: (data: FormData) => void) {
	return async ({ request }: { request: Request }) => {
		const data = await request.formData();
		const values = Object.fromEntries(
			[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
		);
		try {
			fn(data);
			return { action, ok: true };
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action, id: values.id ?? null, fields: e.fields, values });
			throw e;
		}
	};
}

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};
const dir = (data: FormData): -1 | 1 => (str(data, 'dir') === 'up' ? -1 : 1);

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

export const actions: Actions = {
	addDiscount: handler('addDiscount', (data) => {
		saveSavedDiscount(getDb(), discountInput(data));
	}),
	editDiscount: handler('editDiscount', (data) => {
		saveSavedDiscount(getDb(), discountInput(data));
	}),
	archiveDiscount: handler('archiveDiscount', (data) => {
		archiveSavedDiscount(getDb(), str(data, 'id'));
	}),
	restoreDiscount: handler('restoreDiscount', (data) => {
		restoreSavedDiscount(getDb(), str(data, 'id'));
	}),
	moveDiscount: handler('moveDiscount', (data) => {
		moveSavedDiscount(getDb(), str(data, 'id'), dir(data));
	})
};
