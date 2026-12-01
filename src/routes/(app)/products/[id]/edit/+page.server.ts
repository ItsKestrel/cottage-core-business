import { error, fail, redirect } from '@sveltejs/kit';
import { getSettings } from '../../../../../lib/server/settings';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/server/errors';
import { removePhoto } from '../../../../../lib/server/photos';
import {
	archiveProduct,
	getProduct,
	PRODUCT_COLORS,
	restoreProduct,
	setProductPhoto
} from '../../../../../lib/server/products/products';
import {
	readProductForm,
	saveProductForm,
	savePhotoFromForm
} from '../../../../../lib/server/products/form';
import {
	lineChoices,
	productCost,
	productLines
} from '../../../../../lib/server/products/contents';
import { stockByProduct } from '../../../../../lib/server/products/stock';
import { moneyInput } from '../../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const p = getProduct(db, params.id);
	if (!p) error(404, 'Product not found');
	const avg = stockByProduct(db).get(p.id)?.avgCostCents ?? 0;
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
		lines: productLines(db, p.id).map((l) => ({
			key: l.id,
			kind: l.kind,
			itemId: l.itemId,
			amount: l.amountText,
			unit: l.unit
		})),
		colors: PRODUCT_COLORS,
		...lineChoices(db),
		currency: getSettings(db)?.currency ?? 'USD',
		// With no contents the cost is what has been stocked; with contents it is computed live.
		stockAvgCents: productCost(db, p.id) === null && avg > 0 ? avg : (null as number | null)
	};
};

export const actions: Actions = {
	save: async ({ request, params }) => {
		const db = getDb();
		if (!getProduct(db, params.id)) error(404, 'Product not found');
		const data = await request.formData();
		const values = readProductForm(data);
		try {
			saveProductForm(db, values, params.id);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		const photoOk = await savePhotoFromForm(db, params.id, data);
		redirect(303, `/products/${params.id}${photoOk ? '' : '?photoError=1'}`);
	},
	removePhoto: ({ params }) => {
		const db = getDb();
		const p = getProduct(db, params.id);
		if (!p) error(404, 'Product not found');
		if (p.photo) removePhoto(p.photo);
		setProductPhoto(db, params.id, null);
		return { photoRemoved: true };
	},
	archive: async ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		archiveProduct(getDb(), params.id);
		redirect(303, `/products/${params.id}`);
	},
	restore: async ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		restoreProduct(getDb(), params.id);
		redirect(303, `/products/${params.id}`);
	}
};
