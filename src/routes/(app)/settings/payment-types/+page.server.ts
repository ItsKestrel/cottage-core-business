import { getDb } from '../../../../lib/server/db';
import { dir, handler, str } from '../../../../lib/server/form-action';
import { ValidationError } from '../../../../lib/core/errors';
import {
	archivePaymentType,
	listPaymentTypes,
	movePaymentType,
	restorePaymentType,
	savePaymentType
} from '../../../../lib/core/selling/setup';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const all = (await listPaymentTypes(getDb(), { includeArchived: true })).map((p) => ({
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
	});

export const actions: Actions = {
	addPayment: handler('addPayment', async (data) => {
		await savePaymentType(getDb(), { label: str(data, 'label'), isCash: data.has('isCash') });
	}),
	renamePayment: handler('renamePayment', async (data) => {
		await savePaymentType(getDb(), {
			id: str(data, 'id'),
			label: str(data, 'label'),
			isCash: data.has('isCash')
		});
	}),
	archivePayment: handler('archivePayment', async (data) => {
		const db = getDb();
		if ((await listPaymentTypes(db)).length <= 1)
			throw new ValidationError({ paymentType: 'Keep at least one payment type' });
		await archivePaymentType(db, str(data, 'id'));
	}),
	restorePayment: handler('restorePayment', async (data) => {
		await restorePaymentType(getDb(), str(data, 'id'));
	}),
	movePayment: handler('movePayment', async (data) => {
		await movePaymentType(getDb(), str(data, 'id'), dir(data));
	})
};
