// The New order draft, held in the browser until Save. No server imports.
import { moneyInput, parseMoney } from '../../../lib/money';
import { priceSale, type Discount, type TaxSetup } from '../../../lib/sale-math';
import { percentToBps } from '../../../lib/tax-rate';

export type DraftLine = {
	/** For the list in the browser only. */
	key: string;
	/** The stored line's id when editing, '' for a new line. */
	id: string;
	kind: 'product' | 'custom';
	productId: string;
	/** The product's name, or what the custom item is. */
	name: string;
	qty: number;
	/** Price each, as typed. */
	price: string;
	/** The product's menu price, when it is still on the menu. */
	menuCents: number | null;
	/** A kept product line's saved price: a blank price keeps it, as the server does. */
	storedCents: number | null;
	recipeId: string;
	/** Custom lines with no recipe: the rough cost each, as typed; '' when none. */
	roughCost: string;
	taxable: boolean;
};

export type Draft = {
	customerName: string;
	customerPhone: string;
	customerEmail: string;
	customerNotes: string;
	dueDate: string;
	dueTime: string;
	fulfilment: 'pickup' | 'delivery';
	dueNote: string;
	notes: string;
	discountKind: '' | 'percent' | 'amount';
	discountValue: string;
	taxRate: string;
	status: 'new' | 'confirmed';
	lines: DraftLine[];
};

export type MenuProduct = {
	id: string;
	name: string;
	priceCents: number;
	taxable: boolean;
	fresh: number;
};

export type SavedDiscount = {
	id: string;
	label: string;
	kind: 'percent' | 'amount';
	value: number;
};

let seq = 0;
export const lineKey = () => `l${++seq}`;

export const blankDraft = (): Draft => ({
	customerName: '',
	customerPhone: '',
	customerEmail: '',
	customerNotes: '',
	dueDate: '',
	dueTime: '',
	fulfilment: 'pickup',
	dueNote: '',
	notes: '',
	discountKind: '',
	discountValue: '',
	taxRate: '',
	status: 'new',
	lines: []
});

/** Typed money as cents, or `fallback` when blank or unusable. */
export function centsOr(text: string, fallback: number): number {
	try {
		return parseMoney(text) ?? fallback;
	} catch {
		return fallback;
	}
}

/** What a blank price means: a kept line's saved price, else the menu price. */
export const fallbackCents = (l: DraftLine) => l.storedCents ?? l.menuCents;

export const lineCents = (l: DraftLine) => centsOr(l.price, fallbackCents(l) ?? 0);

export function draftDiscount(d: Draft): Discount | null {
	if (d.discountKind === 'percent') {
		const bps = percentToBps(d.discountValue.replace(/%$/, ''));
		return bps && bps <= 10000 ? { kind: 'percent', bps } : null;
	}
	if (d.discountKind === 'amount') {
		const cents = centsOr(d.discountValue, 0);
		return cents > 0 ? { kind: 'amount', cents } : null;
	}
	return null;
}

/** The order's tax: its own typed rate, else the default the page was given. */
export function draftTax(d: Draft, base: TaxSetup): TaxSetup {
	const typed = d.taxRate.trim() === '' ? null : percentToBps(d.taxRate.replace(/%$/, ''));
	return { mode: base.mode, rateBps: typed ?? base.rateBps };
}

export function priceDraft(d: Draft, base: TaxSetup) {
	return priceSale(
		d.lines.map((l) => ({
			qty: l.qty,
			listPriceCents: lineCents(l),
			taxable: l.taxable,
			discount: null
		})),
		draftDiscount(d),
		draftTax(d, base)
	);
}

/** One tap on a menu tile: one more of it. */
export function addProduct(d: Draft, p: MenuProduct): void {
	const l = d.lines.find((x) => x.kind === 'product' && x.productId === p.id);
	if (l) {
		l.qty = Math.min(9999, l.qty + 1);
		return;
	}
	d.lines.push({
		key: lineKey(),
		id: '',
		kind: 'product',
		productId: p.id,
		name: p.name,
		qty: 1,
		price: moneyInput(p.priceCents),
		menuCents: p.priceCents,
		storedCents: null,
		recipeId: '',
		roughCost: '',
		taxable: p.taxable
	});
}

/** The draft as the form's fields, in the order the server reads them. */
export function formFields(d: Draft): [string, string][] {
	const out: [string, string][] = [
		['customerName', d.customerName],
		['customerPhone', d.customerPhone],
		['customerEmail', d.customerEmail],
		['customerNotes', d.customerNotes],
		['dueDate', d.dueDate],
		['dueTime', d.dueTime],
		['fulfilment', d.fulfilment],
		['dueNote', d.dueNote],
		['notes', d.notes],
		['discountKind', d.discountKind],
		['discountValue', d.discountKind ? d.discountValue : ''],
		['taxRate', d.taxRate],
		['status', d.status]
	];
	for (const l of d.lines) {
		out.push(
			['line.id', l.id],
			['line.kind', l.kind],
			['line.productId', l.kind === 'product' ? l.productId : ''],
			['line.description', l.kind === 'custom' ? l.name : ''],
			['line.qty', String(l.qty)],
			['line.price', l.price],
			['line.recipeId', l.kind === 'custom' ? l.recipeId : ''],
			['line.roughCost', l.kind === 'custom' && !l.recipeId ? l.roughCost : ''],
			['line.taxable', l.taxable ? '1' : '0']
		);
	}
	return out;
}

/** Which step shows a server error for each field. */
export const STEP_OF: Record<string, number> = {
	customer: 0,
	lines: 1,
	dueDate: 2,
	dueTime: 2,
	fulfilment: 2,
	discount: 3,
	taxRate: 3
};
