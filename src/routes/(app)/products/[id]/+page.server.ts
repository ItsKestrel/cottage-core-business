import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { readPhotoUpload, removePhoto, savePhoto } from '../../../../lib/server/photos';
import {
	archiveProduct,
	getProduct,
	PRODUCT_COLORS,
	restoreProduct,
	setProductPhoto,
	updateProduct
} from '../../../../lib/server/products/products';
import { readProductForm, toProductInput } from '../../../../lib/server/products/form';
import { recipeForProduct } from '../../../../lib/server/recipes/recipes';
import { getSettings } from '../../../../lib/server/settings';
import { isLowMargin, marginOf } from '../../../../lib/recipe-cost';
import { formatMoney, moneyInput } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const p = getProduct(db, params.id);
	if (!p) error(404, 'Product not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const recipe = recipeForProduct(db, p.id);
	const cost = recipe?.cost ?? null;
	const known = cost !== null && !cost.missingCost;
	const margin = known ? marginOf(p.priceCents, cost.perItemCents) : null;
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
		colors: PRODUCT_COLORS,
		recipe: recipe
			? {
					id: recipe.id,
					name: recipe.name,
					archived: recipe.archived,
					costText: money(recipe.cost.perItemCents),
					costIncomplete: recipe.cost.missingCost
				}
			: null,
		marginText: margin ? money(margin.marginCents) : null,
		marginPercentText:
			margin && margin.marginPercent !== null ? `${Math.round(margin.marginPercent)}%` : null,
		lowMargin: cost ? isLowMargin(p.priceCents, cost, s?.marginWarningPercent ?? 30) : false
	};
};

export const actions: Actions = {
	photo: async ({ request, params }) => {
		const db = getDb();
		if (!getProduct(db, params.id)) error(404, 'Product not found');
		try {
			const file = savePhoto('product', params.id, await readPhotoUpload(await request.formData()));
			setProductPhoto(db, params.id, file);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { photoError: e.fields.photo });
			throw e;
		}
		return { photoSaved: true };
	},
	removePhoto: ({ params }) => {
		const db = getDb();
		const p = getProduct(db, params.id);
		if (!p) error(404, 'Product not found');
		if (p.photo) removePhoto(p.photo);
		setProductPhoto(db, params.id, null);
		return { photoRemoved: true };
	},
	save: async ({ request, params }) => {
		const db = getDb();
		if (!getProduct(db, params.id)) error(404, 'Product not found');
		const values = readProductForm(await request.formData());
		try {
			updateProduct(db, params.id, toProductInput(values));
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		return { ok: true };
	},
	archive: ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		archiveProduct(getDb(), params.id);
		return { ok: true };
	},
	restore: ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		restoreProduct(getDb(), params.id);
		return { ok: true };
	}
};
