import { ValidationError } from '../errors';
import { moneyInput, parseMoney } from '../../money';
import { bpsToPercent, percentToBps } from '../../tax-rate';
import type { Discount } from '../../sale-math';
import type { CustomerRow } from './customers';
import type { OrderDetail, OrderInput, OrderLineInput } from './orders';

/** One line as the form posts it: every value is text, `taxable` is '1' or '0'. */
export type OrderLineValues = {
	/** The stored line's id when editing; '' for a new line. */
	id: string;
	kind: 'product' | 'custom';
	productId: string;
	description: string;
	qty: string;
	/** Each; blank on a product line means the product's price. */
	price: string;
	recipeId: string;
	/** Each, as typed money; '' when none. Custom lines with no recipe only. */
	roughCost: string;
	taxable: boolean;
};

export type OrderFormValues = {
	customerName: string;
	customerPhone: string;
	customerEmail: string;
	customerNotes: string;
	dueDate: string;
	dueTime: string;
	fulfilment: 'pickup' | 'delivery';
	dueNote: string;
	notes: string;
	/** '' for none. */
	discountKind: '' | 'percent' | 'amount';
	/** A percent ("10") or money ("2.50"), as typed. */
	discountValue: string;
	/** A percent; blank uses Settings. */
	taxRate: string;
	/** How a new order starts. */
	status: 'new' | 'confirmed';
	lines: OrderLineValues[];
};

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};
const all = (data: FormData, key: string) =>
	data.getAll(key).map((v) => (typeof v === 'string' ? v.trim() : ''));

export function readOrderForm(data: FormData): OrderFormValues {
	const kinds = all(data, 'line.kind');
	const col = (k: string) => all(data, `line.${k}`);
	const [ids, productIds, descriptions, qtys, prices, recipeIds, roughCosts, taxables] = [
		col('id'),
		col('productId'),
		col('description'),
		col('qty'),
		col('price'),
		col('recipeId'),
		col('roughCost'),
		col('taxable')
	];
	const dk = str(data, 'discountKind');
	return {
		customerName: str(data, 'customerName'),
		customerPhone: str(data, 'customerPhone'),
		customerEmail: str(data, 'customerEmail'),
		customerNotes: str(data, 'customerNotes'),
		dueDate: str(data, 'dueDate'),
		dueTime: str(data, 'dueTime'),
		fulfilment: str(data, 'fulfilment') === 'delivery' ? 'delivery' : 'pickup',
		dueNote: str(data, 'dueNote'),
		notes: str(data, 'notes'),
		discountKind: dk === 'percent' || dk === 'amount' ? dk : '',
		discountValue: str(data, 'discountValue'),
		taxRate: str(data, 'taxRate'),
		status: str(data, 'status') === 'confirmed' ? 'confirmed' : 'new',
		lines: kinds.map((k, i) => ({
			id: ids[i] ?? '',
			kind: k === 'custom' ? 'custom' : 'product',
			productId: productIds[i] ?? '',
			description: descriptions[i] ?? '',
			qty: qtys[i] ?? '',
			price: prices[i] ?? '',
			recipeId: recipeIds[i] ?? '',
			roughCost: roughCosts[i] ?? '',
			taxable: taxables[i] === '1' || taxables[i] === 'on' || taxables[i] === 'true'
		}))
	};
}

/** Typed money to cents; blank is null, anything unusable is undefined. */
function money(text: string): number | null | undefined {
	try {
		return parseMoney(text);
	} catch {
		return undefined;
	}
}

/** Turns typed values into an OrderInput, or throws a ValidationError keyed by field. */
export function toOrderInput(v: OrderFormValues): OrderInput {
	const errors: Record<string, string> = {};

	let discount: Discount | null = null;
	if (v.discountKind === 'percent') {
		const bps = percentToBps(v.discountValue.replace(/%$/, ''));
		if (bps === null || bps < 1 || bps > 10000) errors.discount = 'Enter a percent like 10';
		else discount = { kind: 'percent', bps };
	} else if (v.discountKind === 'amount') {
		const cents = money(v.discountValue);
		if (cents === undefined || cents === null || cents < 1)
			errors.discount = 'Enter an amount like 2.00';
		else discount = { kind: 'amount', cents };
	}

	let taxRateOverrideBps: number | null = null;
	if (v.taxRate !== '') {
		const bps = percentToBps(v.taxRate.replace(/%$/, ''));
		if (bps === null) errors.taxRate = 'Enter a tax rate like 6.5, or leave it blank';
		else taxRateOverrideBps = bps;
	}

	const lines: OrderLineInput[] = [];
	for (const l of v.lines) {
		const qty = /^\d+$/.test(l.qty) ? Number(l.qty) : NaN;
		if (!Number.isInteger(qty) || qty < 1) {
			errors.lines = 'Quantity must be a whole number from 1 to 9999';
			continue;
		}
		const price = money(l.price);
		if (price === undefined) {
			errors.lines = 'Enter each price like 3.00';
			continue;
		}
		const id = l.id ? { id: l.id } : {};
		if (l.kind === 'product') {
			lines.push({
				kind: 'product',
				...id,
				productId: l.productId,
				qty,
				...(price === null ? {} : { priceCents: price }),
				discount: null
			});
		} else {
			const roughCost = l.recipeId ? null : money(l.roughCost);
			if (roughCost === undefined) {
				errors.lines = 'Enter each rough cost like 4.99, or leave it blank';
				continue;
			}
			lines.push({
				kind: 'custom',
				...id,
				description: l.description,
				qty,
				priceCents: price ?? 0,
				recipeId: l.recipeId || null,
				roughCostCents: roughCost,
				taxable: l.taxable,
				discount: null
			});
		}
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);

	return {
		customer: {
			name: v.customerName.trim(),
			phone: v.customerPhone,
			email: v.customerEmail,
			notes: v.customerNotes
		},
		dueDate: v.dueDate,
		dueTime: v.dueTime || null,
		fulfilment: v.fulfilment,
		dueNote: v.dueNote,
		notes: v.notes,
		discount,
		taxRateOverrideBps,
		lines
	};
}

/** A saved order in the form's shape, for editing it. */
export function orderFormValues(o: OrderDetail, customer: CustomerRow | null): OrderFormValues {
	return {
		customerName: o.customerName,
		customerPhone: customer?.phone ?? '',
		customerEmail: customer?.email ?? '',
		customerNotes: customer?.notes ?? '',
		dueDate: o.dueDate,
		dueTime: o.dueTime ?? '',
		fulfilment: o.fulfilment,
		dueNote: o.dueNote ?? '',
		notes: o.notes ?? '',
		discountKind: o.discountKind ?? '',
		discountValue:
			o.discountKind === 'percent'
				? bpsToPercent(o.discountValue ?? 0)
				: o.discountKind === 'amount'
					? moneyInput(o.discountValue ?? 0)
					: '',
		taxRate: o.taxRateOverrideBps === null ? '' : bpsToPercent(o.taxRateOverrideBps),
		status: o.status === 'confirmed' ? 'confirmed' : 'new',
		lines: o.lines.map((l) => ({
			id: l.id,
			kind: l.kind,
			productId: l.productId ?? '',
			description: l.description,
			qty: String(l.qty),
			price: moneyInput(l.listPriceCents),
			recipeId: l.recipeId ?? '',
			roughCost: l.roughCostCents === null ? '' : moneyInput(l.roughCostCents),
			taxable: l.taxable
		}))
	};
}
