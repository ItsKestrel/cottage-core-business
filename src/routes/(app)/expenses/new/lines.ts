// Shared by the page and its server: the shape of one line in the hidden linesJson field.
// Money and other typed numbers stay as the text the person typed; the server parses them.

import { formatMoney, parseMoney } from '../../../../lib/money';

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
