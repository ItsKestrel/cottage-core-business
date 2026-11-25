import { ValidationError } from '../errors';
import { parseMoney } from '../../money';
import type { ProductInput } from './products';

export type ProductFormValues = {
	name: string;
	price: string;
	taxable: boolean;
	forSale: boolean;
	sortOrder: string;
	color: string;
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
		color: text(data, 'color')
	};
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
