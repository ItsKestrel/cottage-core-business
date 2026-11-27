import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { PRODUCT_COLORS } from '../../../../lib/server/products/products';
import { readProductForm, saveProductForm } from '../../../../lib/server/products/form';
import { lineChoices } from '../../../../lib/server/products/contents';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	colors: PRODUCT_COLORS,
	...lineChoices(getDb())
});

export const actions: Actions = {
	default: async ({ request }) => {
		const values = readProductForm(await request.formData());
		let id: string;
		try {
			id = saveProductForm(getDb(), values, null);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		redirect(303, `/products/${id}`);
	}
};
