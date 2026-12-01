import { fail, redirect } from '@sveltejs/kit';
import { getSettings } from '../../../../lib/server/settings';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { PRODUCT_COLORS } from '../../../../lib/server/products/products';
import {
	readProductForm,
	saveProductForm,
	savePhotoFromForm
} from '../../../../lib/server/products/form';
import { lineChoices } from '../../../../lib/server/products/contents';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	colors: PRODUCT_COLORS,
	stockAvgCents: null as number | null,
	currency: getSettings(getDb())?.currency ?? 'USD',
	...lineChoices(getDb())
});

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		const values = readProductForm(data);
		const db = getDb();
		let id: string;
		try {
			id = saveProductForm(db, values, null);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		// A refused photo never undoes the product: the product page says what happened.
		const photoOk = await savePhotoFromForm(db, id, data);
		redirect(303, `/products/${id}${photoOk ? '' : '?photoError=1'}`);
	}
};
