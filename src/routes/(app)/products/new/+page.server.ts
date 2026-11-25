import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { createProduct, PRODUCT_COLORS } from '../../../../lib/server/products/products';
import { readProductForm, toProductInput } from '../../../../lib/server/products/form';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ colors: PRODUCT_COLORS });

export const actions: Actions = {
	default: async ({ request }) => {
		const values = readProductForm(await request.formData());
		let id: string;
		try {
			id = createProduct(getDb(), toProductInput(values)).id;
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		redirect(303, `/products/${id}`);
	}
};
