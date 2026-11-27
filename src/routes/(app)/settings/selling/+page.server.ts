import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { parseDiscountText } from '../../../../lib/discount-text';
import {
	archivePaymentType,
	archiveSavedDiscount,
	listPaymentTypes,
	listSavedDiscounts,
	movePaymentType,
	moveSavedDiscount,
	restorePaymentType,
	restoreSavedDiscount,
	savePaymentType,
	saveSavedDiscount
} from '../../../../lib/server/selling/setup';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	const pays = listPaymentTypes(db, { includeArchived: true });
	const discs = listSavedDiscounts(db, { includeArchived: true });
	return {
		payments: pays.filter((p) => !p.archived),
		archivedPayments: pays.filter((p) => p.archived),
		discounts: discs.filter((d) => !d.archived),
		archivedDiscounts: discs.filter((d) => d.archived)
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
	addPayment: handler('addPayment', (data) => {
		savePaymentType(getDb(), { label: str(data, 'label'), isCash: data.has('isCash') });
	}),
	renamePayment: handler('renamePayment', (data) => {
		savePaymentType(getDb(), {
			id: str(data, 'id'),
			label: str(data, 'label'),
			isCash: data.has('isCash')
		});
	}),
	archivePayment: handler('archivePayment', (data) => {
		const db = getDb();
		if (listPaymentTypes(db).length <= 1)
			throw new ValidationError({ paymentType: 'Keep at least one payment type' });
		archivePaymentType(db, str(data, 'id'));
	}),
	restorePayment: handler('restorePayment', (data) => {
		restorePaymentType(getDb(), str(data, 'id'));
	}),
	movePayment: handler('movePayment', (data) => {
		movePaymentType(getDb(), str(data, 'id'), dir(data));
	}),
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
