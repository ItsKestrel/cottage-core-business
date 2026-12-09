import { dir, handler, str } from '../../../../lib/backend/action';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';
import { ValidationError } from '../../../../lib/core/errors';
import {
	archivePaymentType,
	listPaymentTypes,
	movePaymentType,
	restorePaymentType,
	savePaymentType
} from '../../../../lib/core/selling/setup';

export const load = async ({ db, url }: BackendEvent) => {
	const all = (await listPaymentTypes(db, { includeArchived: true })).map((p) => ({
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

export const actions = {
	addPayment: handler('addPayment', async (data, { db }) => {
		await savePaymentType(db, { label: str(data, 'label'), isCash: data.has('isCash') });
	}),
	renamePayment: handler('renamePayment', async (data, { db }) => {
		await savePaymentType(db, {
			id: str(data, 'id'),
			label: str(data, 'label'),
			isCash: data.has('isCash')
		});
	}),
	archivePayment: handler('archivePayment', async (data, { db }) => {
		if ((await listPaymentTypes(db)).length <= 1)
			throw new ValidationError({ paymentType: 'Keep at least one payment type' });
		await archivePaymentType(db, str(data, 'id'));
	}),
	restorePayment: handler('restorePayment', async (data, { db }) => {
		await restorePaymentType(db, str(data, 'id'));
	}),
	movePayment: handler('movePayment', async (data, { db }) => {
		await movePaymentType(db, str(data, 'id'), dir(data));
	})
} satisfies BackendActions;
