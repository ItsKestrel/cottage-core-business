import { fail, redirect } from '@sveltejs/kit';
import { getSettings } from '../../../../lib/core/settings';
import { ValidationError } from '../../../../lib/core/errors';
import { PRODUCT_COLORS } from '../../../../lib/core/products/products';
import {
	readProductForm,
	saveProductForm,
	savePhotoFromForm
} from '../../../../lib/core/products/form';
import { lineChoices } from '../../../../lib/core/products/contents';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db }: BackendEvent) => ({
	colors: PRODUCT_COLORS,
	stockAvgCents: null as number | null,
	currency: (await getSettings(db))?.currency ?? 'USD',
	...(await lineChoices(db))
});

export const actions = {
	default: async ({ db, files, formData: data }) => {
		const values = readProductForm(data);
		let id: string;
		try {
			id = await saveProductForm(db, values, null);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		// A refused photo never undoes the product: the product page says what happened.
		const photoOk = await savePhotoFromForm(db, files, id, data);
		redirect(303, `/products/${id}${photoOk ? '' : '?photoError=1'}`);
	}
} satisfies BackendActions;
