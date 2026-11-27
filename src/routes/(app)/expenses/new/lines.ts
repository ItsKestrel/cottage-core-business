// Shared by the page and its server: the shape of one line in the hidden linesJson field.
// Money and other typed numbers stay as the text the person typed; the server parses them.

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
