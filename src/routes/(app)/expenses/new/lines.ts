// Shared by the page and its server: the shape of one line in the hidden linesJson field.
// Money and other typed numbers stay as the text the person typed; the server parses them.

import { normalizeBarcode } from '../../../../lib/barcodes';
import { formatMoney, parseMoney } from '../../../../lib/money';
import { UNITS, type UnitId } from '../../../../lib/units';

export type ItemKind = 'ingredient' | 'packaging' | 'supply';

export type StockDraft = {
	kind: 'stock';
	itemId?: string;
	newItem?: { name: string; kind: ItemKind };
	packageId?: string;
	newPackage?: { size: string; unit: string };
	count: string;
	price: string;
	/** Scanned codes riding on this line; remembered on its package at save. */
	barcodes?: string[];
};

export type OtherDraft = {
	kind: 'other';
	description: string;
	categoryId: string;
	amount: string;
};

/** A product bought to resell; its count and price each are typed text. */
export type ResaleDraft = {
	kind: 'resale';
	productId: string;
	count: string;
	price: string;
};

export type LineDraft = StockDraft | OtherDraft | ResaleDraft;

/** Same rules as the server's nameKey, so a typed payee matches a remembered one. */
export const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Compares what the items come to with the amount printed on the receipt (a check, never a limit). */
export function receiptCheck(
	totalCents: number,
	amountText: string,
	currency: string
): { match: true } | { match: false; text: string } {
	let paid: number | null;
	try {
		paid = parseMoney(amountText);
	} catch {
		paid = null;
	}
	if (paid === null || paid === totalCents) return { match: true };
	const money = (c: number) => formatMoney(c, currency, 'en-US');
	return {
		match: false,
		text: `Items come to ${money(totalCents)}. The receipt says ${money(paid)}.`
	};
}

/** Typed money as cents; unparsable text counts as zero. */
export const centsOf = (text: string, allowNegative = false) => {
	try {
		return parseMoney(text, { allowNegative }) ?? 0;
	} catch {
		return 0;
	}
};

/** Select value meaning "type a new one". */
export const NEW = '__new';

export type StockLine = {
	key: number;
	kind: 'stock';
	/** '' (none yet), an item id, or NEW. */
	itemId: string;
	newName: string;
	newKind: ItemKind;
	/** '' (none yet), a package id, or NEW. */
	packageId: string;
	newSize: string;
	newUnit: string;
	count: string;
	price: string;
	/** True once the person typed a price, so pre-fill leaves it alone. */
	priceTyped: boolean;
	/** Canonical codes scanned onto this line; remembered on its package at save. */
	barcodes: string[];
};

export type OtherLine = {
	key: number;
	kind: 'other';
	description: string;
	categoryId: string;
	amount: string;
};

export type ResaleLine = {
	key: number;
	kind: 'resale';
	/** '' (none yet) or a product id. */
	productId: string;
	count: string;
	price: string;
};

export type Line = StockLine | OtherLine | ResaleLine;

/** Field errors per line, keyed by the line's stable key so they never move to another line. */
export type LineErrors = Record<number, Record<string, string>>;

/** What one line comes to, before any share of tax and discounts. */
export const lineCents = (l: Line) => {
	if (l.kind === 'other') return centsOf(l.amount);
	const count = Number(l.count);
	return Number.isFinite(count) && count > 0 ? Math.round(count * centsOf(l.price)) : 0;
};

/** A package as the form knows it; `size` is in `unit` (the item's own unit), null when unknown. */
export type PackageOption = {
	id: string;
	itemId: string;
	label: string;
	needsSize: boolean;
	size?: number | null;
	unit?: string;
};

export type PriceOption = { packageId: string; payeeId: string | null; priceEachCents: number };

/** The last price paid for a package: at this payee if there is one, else at any payee. */
export function lastPrice(
	prices: PriceOption[],
	packageId: string,
	payeeId: string | null
): number | undefined {
	const at = (p: string | null) =>
		prices.find((r) => r.packageId === packageId && r.payeeId === p)?.priceEachCents;
	return (payeeId ? at(payeeId) : undefined) ?? at(null);
}

const unitLabel = (unit: string) => UNITS[unit as UnitId]?.label ?? unit;

/** A package choice that lost its size (a measure change), and so asks for it again. */
export const needsSize = (l: StockLine, packages: PackageOption[]) =>
	l.packageId !== NEW && packages.some((p) => p.id === l.packageId && p.needsSize);

export type RowCtx = {
	items: { id: string; name: string }[];
	packages: PackageOption[];
	products: { id: string; name: string }[];
	categories: { id: string; name: string }[];
	prices: PriceOption[];
	payeeId: string | null;
	currency: string;
	lineErrors: LineErrors;
};

/** Pills that mean the row needs a look, as opposed to a plain label. */
export const WARN_PILLS = ['New item', 'Size needed', 'Check this line'];

/** The text for one compact item row. */
export function rowSummary(
	l: Line,
	ctx: RowCtx
): { title: string; bought: string; amountText: string; pill: string | null; rise: boolean } {
	const amountText = formatMoney(lineCents(l), ctx.currency, 'en-US');
	const bad = Object.keys(ctx.lineErrors[l.key] ?? {}).length > 0;
	if (l.kind === 'other') {
		const category = ctx.categories.find((c) => c.id === l.categoryId)?.name ?? null;
		return {
			title: l.description.trim() || 'Other line',
			bought: '',
			amountText,
			pill: bad ? 'Check this line' : category,
			rise: false
		};
	}
	if (l.kind === 'resale') {
		return {
			title: ctx.products.find((p) => p.id === l.productId)?.name ?? 'Choose a product',
			bought: l.count.trim(),
			amountText,
			pill: bad ? 'Check this line' : 'Resell',
			rise: false
		};
	}
	const isNew = l.itemId === NEW || (l.itemId === '' && l.barcodes.length > 0);
	const title =
		l.itemId === NEW
			? l.newName.trim() || 'New item'
			: (ctx.items.find((i) => i.id === l.itemId)?.name ??
				(l.barcodes.length ? 'New barcode' : 'Choose an item'));
	const pkg =
		l.packageId === NEW
			? l.newSize.trim()
				? `${l.newSize.trim()} ${unitLabel(l.newUnit)}`
				: ''
			: (ctx.packages.find((p) => p.id === l.packageId)?.label ?? '');
	const count = l.count.trim();
	const last =
		l.packageId && l.packageId !== NEW
			? lastPrice(ctx.prices, l.packageId, ctx.payeeId)
			: undefined;
	const priced = l.price.trim() !== '';
	return {
		title,
		bought: pkg ? `${count} × ${pkg}` : count,
		amountText,
		pill: bad
			? 'Check this line'
			: isNew
				? 'New item'
				: needsSize(l, ctx.packages) && l.newSize.trim() === ''
					? 'Size needed'
					: null,
		rise: priced && last !== undefined && centsOf(l.price) > last
	};
}

/** "$4.12/lb", plus the change from the last price per unit when there is one. */
export function perUnitText(
	l: StockLine,
	ctx: Pick<RowCtx, 'packages' | 'prices' | 'payeeId' | 'currency'>
): string | null {
	if (l.price.trim() === '') return null;
	const pkg = l.packageId !== NEW ? ctx.packages.find((p) => p.id === l.packageId) : undefined;
	const typed = Number(l.newSize);
	const [size, unit] =
		l.packageId === NEW || (pkg?.needsSize && l.newSize.trim() !== '')
			? [typed, unitLabel(l.newUnit)]
			: [pkg?.size ?? NaN, pkg?.unit ?? ''];
	if (!(size > 0) || !Number.isFinite(size)) return null;
	const money = (c: number) => formatMoney(Math.round(c), ctx.currency, 'en-US');
	const now = centsOf(l.price) / size;
	const text = `${money(now)}/${unit}`;
	const lastEach = pkg && !pkg.needsSize ? lastPrice(ctx.prices, pkg.id, ctx.payeeId) : undefined;
	if (lastEach === undefined || !pkg?.size) return text;
	const was = lastEach / pkg.size;
	if (Math.round(was) === Math.round(now)) return `${text}, same as last time`;
	return `${text}, ${now > was ? 'up' : 'down'} from ${money(was)}`;
}

/** What the add row offers for a typed name: stock items first, then products, at most 8. */
export function addMatches(
	query: string,
	items: { id: string; name: string }[],
	products: { id: string; name: string }[]
): { kind: 'stock' | 'resale'; id: string; name: string }[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const hit = (name: string) => name.toLowerCase().includes(q);
	return [
		...items
			.filter((i) => hit(i.name))
			.map((i) => ({ kind: 'stock' as const, id: i.id, name: i.name })),
		...products
			.filter((p) => hit(p.name))
			.map((p) => ({ kind: 'resale' as const, id: p.id, name: p.name }))
	].slice(0, 8);
}

/** Digit counts of the product barcodes the app reads (UPC-E, EAN-8, UPC-A, EAN-13, GTIN-14). */
const BARCODE_LENGTHS = new Set([6, 7, 8, 12, 13, 14]);

/**
 * A query typed (or sent by a wedge scanner) into the add row that is shaped like a product
 * barcode: its canonical code, or `code: null` when the check digit is wrong. Null for anything
 * else, which stays an item search.
 */
export function barcodeInQuery(query: string): { code: string | null } | null {
	const digits = query.replace(/[\s-]/g, '');
	if (!/^\d+$/.test(digits) || !BARCODE_LENGTHS.has(digits.length)) return null;
	return { code: normalizeBarcode(digits) };
}
