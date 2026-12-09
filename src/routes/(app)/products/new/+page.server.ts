import { fail, redirect } from '@sveltejs/kit';
import { getSettings } from '../../../../lib/core/settings';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { PRODUCT_COLORS } from '../../../../lib/core/products/products';
import {
	readProductForm,
	saveProductForm,
	savePhotoFromForm
} from '../../../../lib/core/products/form';
import { lineChoices } from '../../../../lib/core/products/contents';
import type { Actions, PageServerLoad } from './$types';
import { serverFiles } from '../../../../lib/server/files';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = () =>
	runExclusive(async () => ({
		colors: PRODUCT_COLORS,
		stockAvgCents: null as number | null,
		currency: (await getSettings(getDb()))?.currency ?? 'USD',
		...(await lineChoices(getDb()))
	}));

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const values = readProductForm(data);
			const db = getDb();
			let id: string;
			try {
				id = await saveProductForm(db, values, null);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
				throw e;
			}
			// A refused photo never undoes the product: the product page says what happened.
			const photoOk = await savePhotoFromForm(db, serverFiles(), id, data);
			redirect(303, `/products/${id}${photoOk ? '' : '?photoError=1'}`);
		});
	}
};
