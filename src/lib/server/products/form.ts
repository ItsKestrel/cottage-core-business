import { ValidationError } from '../errors';
import { parseMoney } from '../../money';
import type { ProductInput } from './products';
import type { ProductLineDraft } from './contents';

export type ProductFormValues = {
	name: string;
	price: string;
	taxable: boolean;
	forSale: boolean;
	sortOrder: string;
	color: string;
	lines: ProductLineDraft[];
};

const text = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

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

/** The editor's hidden JSON field as line drafts; anything malformed reads as no lines. */
function readLines(json: string): ProductLineDraft[] {
	let v: unknown;
	try {
		v = json === '' ? [] : JSON.parse(json);
	} catch {
		return [];
	}
	if (!Array.isArray(v)) return [];
	const str = (x: unknown) => (typeof x === 'string' ? x : '');
	return v
		.filter((l): l is Record<string, unknown> => typeof l === 'object' && l !== null)
		.map((l) => ({
			key: str(l.key) || crypto.randomUUID(),
			kind: l.kind === 'packaging' ? 'packaging' : 'content',
			itemId: str(l.itemId),
			amount: str(l.amount),
			unit: str(l.unit)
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
