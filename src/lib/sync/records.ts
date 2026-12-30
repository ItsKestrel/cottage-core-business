// What a record says now, as the form that would save it. Two versions of a record are compared, kept
// and sent this way, so saving one again is posting its form.
import { and, eq } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { CoreDb } from '../core/db/types';
import {
	customers,
	eventMenuLines,
	events,
	eventSupplies,
	expenseCategories,
	items,
	itemVariants,
	orderBatches,
	orderLines,
	orders,
	packages,
	paymentTypes,
	products,
	recipeCategories,
	recipes,
	sales,
	savedDiscounts
} from '../core/db/schema';
import { rowValues } from '../core/events/form';
import type { Files } from '../core/files';
import { itemEditValues } from '../core/inventory/form';
import { getItem } from '../core/inventory/items';
import { getVariant, givesText } from '../core/inventory/variants';
import { orderFormValues, type OrderLineValues } from '../core/orders/form';
import { getOrder } from '../core/orders/orders';
import { productEditLines, productEditValues } from '../core/products/form';
import { getProduct } from '../core/products/products';
import { getRecipe, toDraft } from '../core/recipes/recipes';
import { getSettings } from '../core/settings';
import { discountText } from '../discount-text';
import { nameKey } from '../name-key';
import { bpsToPercent } from '../tax-rate';
import type { Fields, RecordForm, RecordKind, RecordRef } from './types';

const on = (name: string, value: boolean): Fields => (value ? [[name, 'on']] : []);
const pair = (id: string): [string, string] => {
	const at = id.indexOf('/');
	return at < 0 ? [id, ''] : [id.slice(0, at), id.slice(at + 1)];
};

const byId = async <T extends SQLiteTable & { id: SQLiteColumn }>(
	db: CoreDb,
	table: T,
	id: string
) =>
	(await db
		.select()
		.from(table as SQLiteTable)
		.where(eq(table.id, id))
		.get()) as T['$inferSelect'] | undefined;

async function photoOf(files: Files, name: string | null) {
	const bytes = name ? await files.read('photos', name) : null;
	return name && bytes ? { area: 'photos' as const, name, sha256: await sha256(bytes) } : undefined;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
	return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The date only decides what an order's screen says, never what is saved.
const orderOf = async (db: CoreDb, id: string) => await getOrder(db, id, '1970-01-01');

const lineFields = (l: OrderLineValues): Fields => [
	['line.id', l.id],
	['line.kind', l.kind],
	['line.productId', l.productId],
	['line.description', l.description],
	['line.qty', l.qty],
	['line.price', l.price],
	['line.recipeId', l.recipeId],
	['line.roughCost', l.roughCost],
	['line.taxable', l.taxable ? '1' : '0']
];

/** What can be archived, and the page action that does it. Restoring one is `restore…`. */
const ARCHIVED: Record<
	string,
	{ table: SQLiteTable; url: (row: Record<string, string>) => string; field?: string }
> = {
	recipes: { table: recipes, url: (r) => `/recipes/${r.id}?/archive` },
	products: { table: products, url: (r) => `/products/${r.id}/edit?/archive` },
	items: { table: items, url: (r) => `/inventory/${r.id}/edit?/archive` },
	events: { table: events, url: (r) => `/events/${r.id}?/archive` },
	item_variants: {
		table: itemVariants,
		url: (r) => `/inventory/${r.itemId}?/archiveVariant`,
		field: 'variantId'
	},
	packages: { table: packages, url: (r) => `/inventory/${r.itemId}?/archivePackage`, field: 'id' },
	expense_categories: {
		table: expenseCategories,
		url: () => '/settings/categories?/archive',
		field: 'id'
	},
	recipe_categories: {
		table: recipeCategories,
		url: () => '/settings/recipe-categories?/archive',
		field: 'id'
	},
	saved_discounts: {
		table: savedDiscounts,
		url: () => '/settings/discounts?/archiveDiscount',
		field: 'id'
	},
	payment_types: {
		table: paymentTypes,
		url: () => '/settings/payment-types?/archivePayment',
		field: 'id'
	}
};

const CARD_PAGE: Record<string, string> = {
	business: 'business',
	tax: 'money',
	cost: 'money',
	locks: 'security',
	barcodes: 'expenses'
};

const archivedIf = (row: { archivedAt: number | null }) =>
	row.archivedAt === null ? {} : { archived: true as const };

const FORMS: Record<
	RecordKind,
	(db: CoreDb, id: string, files: Files) => Promise<RecordForm | null>
> = {
	async recipe(db, id) {
		const r = await getRecipe(db, id);
		return (
			r && {
				url: `/recipes/${id}/edit`,
				fields: [['recipeJson', JSON.stringify(toDraft(r))]],
				...archivedIf((await byId(db, recipes, id))!)
			}
		);
	},
	async 'recipe-photo'(db, id, files) {
		const r = await byId(db, recipes, id);
		if (!r) return null;
		const photo = await photoOf(files, r.photo);
		return photo
			? { url: `/recipes/${id}?/photo`, fields: [], photo, ...archivedIf(r) }
			: { url: `/recipes/${id}?/removePhoto`, fields: [], ...archivedIf(r) };
	},
	async order(db, id) {
		const o = await orderOf(db, id);
		if (!o) return null;
		const {
			lines,
			status: _status,
			...rest
		} = orderFormValues(o, (await byId(db, customers, o.customerId)) ?? null);
		return {
			url: `/orders/${id}/edit`,
			fields: [...(Object.entries(rest) as Fields), ...lines.flatMap(lineFields)]
		};
	},
	async 'order-items'(db, id) {
		const o = await orderOf(db, id);
		if (!o) return null;
		return {
			url: `/orders/${id}/edit`,
			fields: orderFormValues(o, null).lines.flatMap((l): Fields => [
				['line.kind', l.kind],
				['line.productId', l.productId],
				['line.recipeId', l.recipeId],
				['line.description', l.description],
				['line.qty', l.qty]
			])
		};
	},
	async 'order-status'(db, id) {
		const o = await byId(db, orders, id);
		if (!o) return null;
		// Once closed it is what it is; until then, one that moved on its own isn't anyone's edit.
		const moved = o.statusAuto && o.status !== 'picked_up' && o.status !== 'cancelled';
		return { url: `/orders/${id}?/status`, fields: [['status', moved ? 'auto' : o.status]] };
	},
	async 'order-batches'(db, id) {
		const [orderId, recipeId] = pair(id);
		if (!(await byId(db, orders, orderId)) || !(await byId(db, recipes, recipeId))) return null;
		const row = await db
			.select()
			.from(orderBatches)
			.where(and(eq(orderBatches.orderId, orderId), eq(orderBatches.recipeId, recipeId)))
			.get();
		return {
			url: `/orders/${orderId}?/batches`,
			fields: [
				['recipeId', recipeId],
				['batches', row ? String(row.batches) : '']
			]
		};
	},
	async 'order-line'(db, id) {
		const l = await byId(db, orderLines, id);
		return (
			(l && {
				url: `/orders/${l.orderId}?/setAside`,
				fields: [
					['lineId', id],
					['qty', String(l.setAsideQty)]
				]
			}) ??
			null
		);
	},
	async item(db, id) {
		const i = await getItem(db, id);
		if (!i) return null;
		const { noCost, untracked, ...measure } = itemEditValues(i);
		return {
			url: `/inventory/${id}/edit?/save`,
			fields: [
				['name', i.name],
				['kind', i.kind],
				['category', i.category ?? ''],
				...(Object.entries(measure) as Fields),
				...on('noCost', noCost),
				...on('untracked', untracked)
			],
			...(i.archived ? { archived: true as const } : {})
		};
	},
	async 'item-variant'(db, id) {
		const v = await getVariant(db, id);
		const item = v && (await getItem(db, v.itemId));
		if (!v || !item) return null;
		return {
			url: `/inventory/${v.itemId}?/editVariant`,
			fields: [
				['variantId', id],
				['name', v.name],
				['unit', v.unit],
				['countLabel', v.countLabel ?? ''],
				['gives', v.needsYield ? '' : givesText(v, item)]
			],
			...(v.archived ? { archived: true as const } : {})
		};
	},
	async product(db, id, files) {
		const p = await getProduct(db, id);
		if (!p) return null;
		const { priceInput, taxable, forSale, ...rest } = productEditValues(p);
		// A line's own id is new at every save, so its place stands for it.
		const lines = (await productEditLines(db, id)).map((l, i) => ({ ...l, key: `line-${i}` }));
		const photo = await photoOf(files, p.photo);
		return {
			url: `/products/${id}/edit?/save`,
			fields: [
				...(Object.entries(rest) as Fields),
				['price', priceInput],
				...on('taxable', taxable),
				...on('forSale', forSale),
				['lines', JSON.stringify(lines)]
			],
			...(photo ? { photo } : {}),
			...(p.archived ? { archived: true as const } : {})
		};
	},
	async 'product-sale'(db, id) {
		const p = await getProduct(db, id);
		return (
			p && {
				url: `/products/${id}?/forSale`,
				fields: on('forSale', p.forSale),
				...(p.archived ? { archived: true as const } : {})
			}
		);
	},
	async event(db, id) {
		const e = await byId(db, events, id);
		return e
			? {
					url: `/events/${id}/edit`,
					fields: Object.entries(rowValues(e)) as Fields,
					...archivedIf(e)
				}
			: null;
	},
	async 'event-menu-line'(db, id) {
		const [eventId, productId] = pair(id);
		const e = await byId(db, events, eventId);
		if (!e || !(await byId(db, products, productId))) return null;
		const row = await db
			.select()
			.from(eventMenuLines)
			.where(and(eq(eventMenuLines.eventId, eventId), eq(eventMenuLines.productId, productId)))
			.get();
		return {
			url: `/events/${eventId}?/setQty`,
			fields: [
				['product', productId],
				['qty', String(row?.qty ?? 0)]
			],
			...archivedIf(e)
		};
	},
	async 'event-supply'(db, id) {
		const s = await byId(db, eventSupplies, id);
		if (!s) return null;
		return {
			url: `/events/${s.eventId}?/editSupply`,
			fields: [
				['supplyId', id],
				['itemId', s.itemId],
				['containers', String(s.containers)],
				['qtyEach', String(s.qtyEach)],
				['unit', s.unit]
			]
		};
	},
	async 'sale-event'(db, id) {
		const s = await byId(db, sales, id);
		return s
			? { url: `/reports/sales/booth/${id}?/event`, fields: [['eventId', s.eventId ?? '']] }
			: null;
	},
	async 'expense-category'(db, id) {
		const c = await byId(db, expenseCategories, id);
		return c
			? {
					url: '/settings/categories?/rename',
					fields: [
						['id', id],
						['name', c.name]
					],
					...archivedIf(c)
				}
			: null;
	},
	async 'recipe-category'(db, id) {
		const c = await byId(db, recipeCategories, id);
		return c
			? {
					url: '/settings/recipe-categories?/rename',
					fields: [
						['id', id],
						['name', c.name]
					],
					...archivedIf(c)
				}
			: null;
	},
	async 'payment-type'(db, id) {
		const p = await byId(db, paymentTypes, id);
		return p
			? {
					url: '/settings/payment-types?/renamePayment',
					fields: [['id', id], ['label', p.label], ...on('isCash', p.isCash)],
					...archivedIf(p)
				}
			: null;
	},
	async discount(db, id) {
		const d = await byId(db, savedDiscounts, id);
		return d
			? {
					url: '/settings/discounts?/editDiscount',
					fields: [
						['id', id],
						['label', d.label],
						[
							'amount',
							discountText(
								d.kind === 'percent'
									? { kind: 'percent', bps: d.value }
									: { kind: 'amount', cents: d.value }
							)
						]
					],
					...archivedIf(d)
				}
			: null;
	},
	async settings(db, card) {
		const s = await getSettings(db);
		if (!s || !Object.hasOwn(CARD_PAGE, card)) return null;
		const cards: Record<string, Fields> = {
			business: [
				['businessName', s.businessName],
				['currency', s.currency],
				['timezone', s.timezone]
			],
			tax: [
				['taxMode', s.taxMode],
				['taxRatePercent', bpsToPercent(s.taxRateBps)]
			],
			cost: [
				['costWindow', String(s.costWindow)],
				['marginWarningPercent', String(s.marginWarningPercent)]
			],
			locks: [
				['autoLockMinutes', String(s.autoLockMinutes)],
				['bakingLockMinutes', String(s.bakingLockMinutes)]
			],
			barcodes: on('barcodeLookup', s.barcodeLookup)
		};
		return { url: `/settings/${CARD_PAGE[card]}?/${card}`, fields: cards[card] };
	},
	async archived(db, id) {
		const colon = id.indexOf(':');
		const name = id.slice(0, colon);
		const rowId = id.slice(colon + 1);
		const kind = Object.hasOwn(ARCHIVED, name) ? ARCHIVED[name] : null;
		if (!kind) return null;
		const row = await byId(db, kind.table as typeof packages, rowId);
		if (!row) return null;
		const url = kind.url(row as unknown as Record<string, string>);
		return {
			// Events and packages have no way back; their address still says which state this is.
			url: row.archivedAt === null ? url.replace('?/archive', '?/restore') : url,
			fields: kind.field ? [[kind.field, rowId]] : []
		};
	}
};

/** The form that would save the record exactly as it is now; null when there's no such record. */
export const recordForm = async (
	db: CoreDb,
	files: Files,
	ref: RecordRef
): Promise<RecordForm | null> => await FORMS[ref.kind](db, ref.id, files);

/** Line ids, and what an order's form shows of its customer: that changes with their other orders. */
const NOT_ITS_OWN = new Set(['line.id', 'customerPhone', 'customerEmail', 'customerNotes']);

/** Whether both say the same. Fields may come in any order between names. */
export function sameForm(a: RecordForm | null, b: RecordForm | null): boolean {
	if (!a || !b) return a === b;
	const key = (f: RecordForm) => {
		const values = new Map<string, string[]>();
		for (const [name, value] of f.fields)
			if (!NOT_ITS_OWN.has(name))
				values.set(name, [
					...(values.get(name) ?? []),
					name === 'customerName' ? nameKey(value) : value
				]);
		return JSON.stringify([
			f.url,
			[...values].sort(([x], [y]) => (x < y ? -1 : 1)),
			f.photo?.sha256 ?? null,
			f.archived ?? false
		]);
	};
	return key(a) === key(b);
}
