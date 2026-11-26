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
import { formatMoney, moneyInput, parseMoney } from '../../../../lib/money';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import {
	addStockByHand,
	freeze,
	listProductMovements,
	stockByProduct,
	thaw,
	voidProductMovement
} from '../../../../lib/server/products/stock';
import type { Actions, PageServerLoad } from './$types';

const MOVE_LABEL = {
	opening: 'Added by hand',
	batch: 'Batch',
	freeze: 'Frozen',
	thaw: 'Thawed'
} as const;

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const movementText = (fresh: number, frozen: number) =>
	[fresh !== 0 ? `${signed(fresh)} fresh` : '', frozen !== 0 ? `${signed(frozen)} frozen` : '']
		.filter(Boolean)
		.join(', ');

const wholeNumber = (text: string) => (/^[0-9]+$/.test(text) ? Number(text) : NaN);

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const p = getProduct(db, params.id);
	if (!p) error(404, 'Product not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const timezone = s?.timezone ?? 'UTC';
	const st = stockByProduct(db).get(p.id) ?? { fresh: 0, frozen: 0, avgCostCents: 0 };
	const dateText = (ms: number) =>
		new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric' }).format(
			new Date(ms)
		);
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
		stock: {
			summary: `Fresh ${st.fresh} · Frozen ${st.frozen} · Average cost ${money(st.avgCostCents)}`,
			history: listProductMovements(db, p.id, 20).map((m) => ({
				id: m.id,
				batchId: m.batchId,
				voidable: m.type !== 'batch' && m.batchId === null,
				text: `${dateText(m.occurredAt)} - ${MOVE_LABEL[m.type]}: ${movementText(m.freshDelta, m.frozenDelta)}${
					m.unitCostCents !== null ? ` at ${money(m.unitCostCents)} each` : ''
				}`
			}))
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

type StockAction = 'freeze' | 'thaw' | 'addStock' | 'voidMove';

/** Runs a stock write and reports success, or the field errors for the form that sent it. */
function stockAction(
	stock: StockAction,
	run: (data: FormData, id: string, userId: string | null) => void
) {
	return async ({
		request,
		params,
		locals
	}: {
		request: Request;
		params: { id: string };
		locals: App.Locals;
	}) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		try {
			run(await request.formData(), params.id, locals.user?.id ?? null);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { stock, fields: e.fields });
			throw e;
		}
		return { stock, saved: true };
	};
}

const text = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

export const actions: Actions = {
	freeze: stockAction('freeze', (data, productId, userId) =>
		freeze(getDb(), {
			productId,
			qty: wholeNumber(text(data, 'qty')),
			occurredAt: Date.now(),
			userId
		})
	),
	thaw: stockAction('thaw', (data, productId, userId) =>
		thaw(getDb(), {
			productId,
			qty: wholeNumber(text(data, 'qty')),
			occurredAt: Date.now(),
			userId
		})
	),
	addStock: stockAction('addStock', (data, productId, userId) => {
		const errors: Record<string, string> = {};
		const qty = wholeNumber(text(data, 'qty'));
		if (!(qty >= 1)) errors.qty = 'Quantity must be a whole number of 1 or more';
		let unitCostCents = 0;
		try {
			const c = parseMoney(text(data, 'cost'));
			if (c === null) errors.unitCost = 'Enter what each one cost';
			else unitCostCents = c;
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
			errors.unitCost = e.message;
		}
		let occurredAt = Date.now();
		try {
			occurredAt = parseOccurredAt(text(data, 'date'), getSettings(getDb())?.timezone ?? 'UTC');
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		if (Object.keys(errors).length) throw new ValidationError(errors);
		addStockByHand(getDb(), {
			productId,
			qty,
			unitCostCents,
			frozen: data.get('frozen') === 'on',
			occurredAt,
			userId
		});
	}),
	voidMove: stockAction('voidMove', (data, productId) =>
		voidProductMovement(getDb(), text(data, 'id'), text(data, 'reason'), Date.now(), { productId })
	),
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
