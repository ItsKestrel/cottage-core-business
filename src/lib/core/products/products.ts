import { asc, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { products } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../inventory/items';
import { clock, newId } from '../action-scope';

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

function toProduct(r: Row): Product {
	return {
		id: r.id,
		name: r.name,
		priceCents: r.priceCents,
		taxable: r.taxable,
		forSale: r.forSale,
		sortOrder: r.sortOrder,
		color: r.color,
		photo: r.photo,
		archived: r.archivedAt !== null
	};
}

async function prepare(db: CoreDb, input: ProductInput, existingId: string | null) {
	const errors: Record<string, string> = {};
	const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
	if (name.length < 1 || name.length > 80) errors.name = 'Enter a name';
	else {
		const dupe = await db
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

export async function createProduct(db: CoreDb, input: ProductInput): Promise<Product> {
	const values = await prepare(db, input, null);
	const id = newId('product');
	await db
		.insert(products)
		.values({ id, ...values, createdAt: clock() })
		.run();
	return (await getProduct(db, id))!;
}

export async function updateProduct(db: CoreDb, id: string, input: ProductInput): Promise<Product> {
	const current = await db
		.select({ id: products.id })
		.from(products)
		.where(eq(products.id, id))
		.get();
	if (!current) throw new ValidationError({ product: 'Product not found' });
	const values = await prepare(db, input, id);
	// Keep the current order when the form doesn't send one.
	if (!Number.isInteger(input.sortOrder)) {
		const { sortOrder } = (await db.select().from(products).where(eq(products.id, id)).get())!;
		values.sortOrder = sortOrder;
	}
	await db.update(products).set(values).where(eq(products.id, id)).run();
	return (await getProduct(db, id))!;
}

export async function getProduct(db: CoreDb, id: string): Promise<Product | null> {
	const row = await db.select().from(products).where(eq(products.id, id)).get();
	return row ? toProduct(row) : null;
}

export async function setProductPhoto(db: CoreDb, id: string, photo: string | null): Promise<void> {
	await db.update(products).set({ photo }).where(eq(products.id, id)).run();
}

export async function listProducts(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): Promise<Product[]> {
	const rows = await db
		.select()
		.from(products)
		.where(opts.includeArchived ? undefined : isNull(products.archivedAt))
		.orderBy(asc(products.sortOrder))
		.all();
	rows.sort(
		(a, b) =>
			a.sortOrder - b.sortOrder || a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en')
	);
	return rows.map(toProduct);
}

export async function archiveProduct(db: CoreDb, id: string): Promise<void> {
	await db.update(products).set({ archivedAt: clock() }).where(eq(products.id, id)).run();
}

export async function restoreProduct(db: CoreDb, id: string): Promise<void> {
	await db.update(products).set({ archivedAt: null }).where(eq(products.id, id)).run();
}

export async function setProductForSale(db: CoreDb, id: string, forSale: boolean): Promise<void> {
	await db.update(products).set({ forSale }).where(eq(products.id, id)).run();
}
