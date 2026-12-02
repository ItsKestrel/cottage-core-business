import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	archivePaymentType,
	listPaymentTypes,
	movePaymentType,
	restorePaymentType,
	savePaymentType
} from '../../../../lib/server/selling/setup';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const all = listPaymentTypes(getDb(), { includeArchived: true }).map((p) => ({
		id: p.id,
		name: p.label,
		detail: p.isCash ? 'counts change' : '',
		isCash: p.isCash,
		archived: p.archived
	}));
	const items = all.filter((p) => !p.archived);
	const want = url.searchParams.get('item');
	return {
		items,
		archived: all.filter((p) => p.archived),
		selected: items.find((p) => p.id === want)?.id ?? null,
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
	})
};
