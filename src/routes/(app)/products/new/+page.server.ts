import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import type { AppDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { createProduct, PRODUCT_COLORS } from '../../../../lib/server/products/products';
import { readProductForm, toProductInput } from '../../../../lib/server/products/form';
import { lineChoices, saveProductLines } from '../../../../lib/server/products/contents';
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
			const db = getDb();
			const input = toProductInput(values);
			// One transaction, so bad lines don't leave a product behind.
			id = db.transaction((tx) => {
				const t = tx as unknown as AppDb;
				const made = createProduct(t, input).id;
				saveProductLines(t, made, values.lines);
				return made;
			});
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		redirect(303, `/products/${id}`);
	}
};
