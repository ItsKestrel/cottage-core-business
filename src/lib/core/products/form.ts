import { ValidationError } from '../errors';
import { moneyInput, parseMoney } from '../../money';
import type { Files } from '../files';
import { readPhotoUpload, savePhoto } from '../photos';
import {
	createProduct,
	setProductPhoto,
	updateProduct,
	type Product,
	type ProductInput
} from './products';
import {
	checkProductLines,
	productLines,
	saveProductLines,
	type ProductLineDraft
} from './contents';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { newId } from '../action-scope';

export type ProductFormValues = {
	name: string;
	price: string;
	taxable: boolean;
	forSale: boolean;
	sortOrder: string;
	color: string;
	/** Null when the form sent no usable lines field: existing lines are then left alone. */
	lines: ProductLineDraft[] | null;
};

const text = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

/** What the edit form shows for a product. */
export const productEditValues = (p: Product) => ({
	name: p.name,
	priceInput: moneyInput(p.priceCents),
	taxable: p.taxable,
	forSale: p.forSale,
	sortOrder: String(p.sortOrder),
	color: p.color ?? ''
});

export const productEditLines = async (db: CoreDb, id: string) =>
	(await productLines(db, id)).map((l) => ({
		key: l.id,
		kind: l.kind,
		itemId: l.itemId,
		amount: l.amountText,
		unit: l.unit
	}));

export function readProductForm(data: FormData): ProductFormValues {
	return {
		name: text(data, 'name'),
		price: text(data, 'price'),
		taxable: data.get('taxable') === 'on',
		forSale: data.get('forSale') === 'on',
		sortOrder: text(data, 'sortOrder'),
		color: text(data, 'color'),
		lines: readLines(text(data, 'lines'))
	};
}

/** The editor's hidden JSON field as line drafts; absent or malformed reads as null. */
function readLines(json: string): ProductLineDraft[] | null {
	if (json === '') return null;
	let v: unknown;
	try {
		v = JSON.parse(json);
	} catch {
		return null;
	}
	if (!Array.isArray(v)) return null;
	const str = (x: unknown) => (typeof x === 'string' ? x : '');
	return v
		.filter((l): l is Record<string, unknown> => typeof l === 'object' && l !== null)
		.map((l) => ({
			key: str(l.key) || newId('line-key'),
			kind: l.kind === 'packaging' ? 'packaging' : 'content',
			itemId: str(l.itemId),
			amount: str(l.amount),
			unit: str(l.unit),
			newName: str(l.newName)
		}));
}

/** Turns typed values into a ProductInput, or throws a ValidationError keyed by field. */
export function toProductInput(v: ProductFormValues): ProductInput {
	const errors: Record<string, string> = {};
	let priceCents = 0;
	try {
		const cents = parseMoney(v.price);
		if (cents === null) errors.price = 'Enter a price like 3.00';
		else priceCents = cents;
	} catch (e) {
		if (!(e instanceof RangeError)) throw e;
		errors.price = 'Enter a price like 3.00';
	}
	let sortOrder: number | undefined;
	if (v.sortOrder !== '') {
		const n = Number(v.sortOrder);
		if (Number.isInteger(n)) sortOrder = n;
		else errors.sortOrder = 'Sort order must be a whole number';
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return {
		name: v.name,
		priceCents,
		taxable: v.taxable,
		forSale: v.forSale,
		sortOrder,
		color: v.color === '' ? null : v.color
	};
}

/**
 * Creates (no id) or updates a product with its lines in one transaction. Field errors from the
 * product and from the lines come back together. Absent lines leave an existing product's alone.
 */
export async function saveProductForm(
	db: CoreDb,
	v: ProductFormValues,
	id: string | null
): Promise<string> {
	const lineErrors = v.lines ? (await checkProductLines(db, id ?? '', v.lines)).errors : {};
	try {
		const input = toProductInput(v);
		return await withTransaction(db, async (t) => {
			const productId = id ?? (await createProduct(t, input)).id;
			if (id) await updateProduct(t, id, input);
			if (v.lines) await saveProductLines(t, productId, v.lines);
			return productId;
		});
	} catch (e) {
		if (e instanceof ValidationError) throw new ValidationError({ ...e.fields, ...lineErrors });
		throw e;
	}
}

/**
 * Saves the form's optional `photo` file onto the product, after the product itself. Returns
 * false when the photo was refused; the product is already saved by then.
 */
export async function savePhotoFromForm(
	db: CoreDb,
	files: Files,
	id: string,
	data: FormData
): Promise<boolean> {
	const file = data.get('photo');
	if (!(file instanceof File) || file.size === 0) return true;
	try {
		await setProductPhoto(
			db,
			id,
			await savePhoto(files, 'product', id, await readPhotoUpload(data))
		);
		return true;
	} catch (e) {
		if (e instanceof ValidationError) return false;
		throw e;
	}
}
