import { asc, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { products, recipes } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../inventory/items';

export type Product = {
	id: string;
	name: string;
	priceCents: number;
	taxable: boolean;
	forSale: boolean;
	sortOrder: number;
	color: string | null;
	photo: string | null;
	archived: boolean;
	recipeId: string | null;
};

export type ProductInput = {
	name: string;
	priceCents: number;
	taxable: boolean;
	forSale: boolean;
	sortOrder?: number;
	color?: string | null;
};

/** Each hex gives at least 4.5:1 contrast with white text. */
export const PRODUCT_COLORS: { id: string; label: string; hex: string }[] = [
	{ id: 'brown', label: 'Brown', hex: '#7a4a21' },
	{ id: 'tan', label: 'Tan', hex: '#7d5f2a' },
	{ id: 'red', label: 'Red', hex: '#b3261e' },
	{ id: 'orange', label: 'Orange', hex: '#a34700' },
	{ id: 'yellow', label: 'Yellow', hex: '#73570a' },
	{ id: 'green', label: 'Green', hex: '#2e6b34' },
	{ id: 'blue', label: 'Blue', hex: '#1d5fa8' },
	{ id: 'purple', label: 'Purple', hex: '#6b3fa0' }
];

export const ARCHIVED_PRODUCT_NAME = 'An archived product has this name - restore it from Archived';

type Row = typeof products.$inferSelect;

function toProduct(r: Row, recipeId: string | null): Product {
	return {
		id: r.id,
		name: r.name,
		priceCents: r.priceCents,
		taxable: r.taxable,
		forSale: r.forSale,
		sortOrder: r.sortOrder,
		color: r.color,
		photo: r.photo,
		archived: r.archivedAt !== null,
		recipeId
	};
}

function recipeIdFor(db: AppDb, productId: string): string | null {
	return (
		db.select({ id: recipes.id }).from(recipes).where(eq(recipes.productId, productId)).get()?.id ??
		null
	);
}

function prepare(db: AppDb, input: ProductInput, existingId: string | null) {
	const errors: Record<string, string> = {};
	const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
	if (name.length < 1 || name.length > 80) errors.name = 'Enter a name';
	else {
		const dupe = db
			.select({ id: products.id, archivedAt: products.archivedAt })
			.from(products)
			.where(eq(products.nameKey, nameKey(name)))
			.get();
		if (dupe && dupe.id !== existingId)
			errors.name =
				dupe.archivedAt !== null ? ARCHIVED_PRODUCT_NAME : 'A product already has this name';
	}
	if (!(
		typeof input.priceCents === 'number' &&
		Number.isInteger(input.priceCents) &&
		input.priceCents >= 0
	))
		errors.price = 'Price must be 0 or more';
	const color = input.color ?? null;
	if (color !== null && !(typeof color === 'string' && /^#[0-9a-f]{6}$/.test(color)))
		errors.color = 'Choose a color';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return {
		name,
		nameKey: nameKey(name),
		priceCents: input.priceCents,
		taxable: !!input.taxable,
		forSale: !!input.forSale,
		sortOrder: Number.isInteger(input.sortOrder) ? input.sortOrder! : 0,
		color
	};
}

export function createProduct(db: AppDb, input: ProductInput): Product {
	const values = prepare(db, input, null);
	const id = crypto.randomUUID();
	db.insert(products)
		.values({ id, ...values, createdAt: Date.now() })
		.run();
	return getProduct(db, id)!;
}

export function updateProduct(db: AppDb, id: string, input: ProductInput): Product {
	const current = db.select({ id: products.id }).from(products).where(eq(products.id, id)).get();
	if (!current) throw new ValidationError({ product: 'Product not found' });
	const values = prepare(db, input, id);
	// Keep the current order when the form doesn't send one.
	if (!Number.isInteger(input.sortOrder)) {
		const { sortOrder } = db.select().from(products).where(eq(products.id, id)).get()!;
		values.sortOrder = sortOrder;
	}
	db.update(products).set(values).where(eq(products.id, id)).run();
	return getProduct(db, id)!;
}

export function getProduct(db: AppDb, id: string): Product | null {
	const row = db.select().from(products).where(eq(products.id, id)).get();
	return row ? toProduct(row, recipeIdFor(db, id)) : null;
}

export function setProductPhoto(db: AppDb, id: string, photo: string | null): void {
	db.update(products).set({ photo }).where(eq(products.id, id)).run();
}

export function listProducts(db: AppDb, opts: { includeArchived?: boolean } = {}): Product[] {
	const rows = db
		.select()
		.from(products)
		.where(opts.includeArchived ? undefined : isNull(products.archivedAt))
		.orderBy(asc(products.sortOrder))
		.all();
	rows.sort(
		(a, b) =>
			a.sortOrder - b.sortOrder || a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en')
	);
	return rows.map((r) => toProduct(r, recipeIdFor(db, r.id)));
}

export function archiveProduct(db: AppDb, id: string): void {
	db.update(products).set({ archivedAt: Date.now() }).where(eq(products.id, id)).run();
}

export function restoreProduct(db: AppDb, id: string): void {
	db.update(products).set({ archivedAt: null }).where(eq(products.id, id)).run();
}
