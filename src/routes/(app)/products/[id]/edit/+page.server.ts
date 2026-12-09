import { error, fail, redirect } from '@sveltejs/kit';
import { getSettings } from '../../../../../lib/core/settings';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/core/errors';
import { removePhoto } from '../../../../../lib/core/photos';
import {
	archiveProduct,
	getProduct,
	PRODUCT_COLORS,
	restoreProduct,
	setProductPhoto
} from '../../../../../lib/core/products/products';
import {
	readProductForm,
	saveProductForm,
	savePhotoFromForm
} from '../../../../../lib/core/products/form';
import { lineChoices, productLines } from '../../../../../lib/core/products/contents';
import { stockByProduct } from '../../../../../lib/core/products/stock';
import { moneyInput } from '../../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';
import { serverFiles } from '../../../../../lib/server/files';
import { runExclusive } from '../../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ params }) =>
	runExclusive(async () => {
		const db = getDb();
		const p = await getProduct(db, params.id);
		if (!p) error(404, 'Product not found');
		const avg = (await stockByProduct(db)).get(p.id)?.avgCostCents ?? 0;
		return {
			product: {
				id: p.id,
				name: p.name,
				priceInput: moneyInput(p.priceCents),
				taxable: p.taxable,
				forSale: p.forSale,
				sortOrder: String(p.sortOrder),
				color: p.color ?? '',
				archived: p.archived,
				hasPhoto: p.photo !== null
			},
			lines: (await productLines(db, p.id)).map((l) => ({
				key: l.id,
				kind: l.kind,
				itemId: l.itemId,
				amount: l.amountText,
				unit: l.unit
			})),
			colors: PRODUCT_COLORS,
			...(await lineChoices(db)),
			currency: (await getSettings(db))?.currency ?? 'USD',
			// What has been stocked; the form uses it whenever it has no content lines.
			stockAvgCents: avg > 0 ? avg : (null as number | null)
		};
	});

export const actions: Actions = {
	save: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			if (!(await getProduct(db, params.id))) error(404, 'Product not found');
			const values = readProductForm(data);
			try {
				await saveProductForm(db, values, params.id);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
				throw e;
			}
			const photoOk = await savePhotoFromForm(db, serverFiles(), params.id, data);
			redirect(303, `/products/${params.id}${photoOk ? '' : '?photoError=1'}`);
		});
	},
	removePhoto: ({ params }) =>
		runExclusive(async () => {
			const db = getDb();
			const p = await getProduct(db, params.id);
			if (!p) error(404, 'Product not found');
			if (p.photo) await removePhoto(serverFiles(), p.photo);
			await setProductPhoto(db, params.id, null);
			return { photoRemoved: true };
		}),
	archive: ({ params }) =>
		runExclusive(async () => {
			if (!(await getProduct(getDb(), params.id))) error(404, 'Product not found');
			await archiveProduct(getDb(), params.id);
			redirect(303, `/products/${params.id}`);
		}),
	restore: ({ params }) =>
		runExclusive(async () => {
			if (!(await getProduct(getDb(), params.id))) error(404, 'Product not found');
			await restoreProduct(getDb(), params.id);
			redirect(303, `/products/${params.id}`);
		})
};
