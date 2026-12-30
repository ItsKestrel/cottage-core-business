// What each page action does to the records, so one done on another device can be performed here.
import type { BasisSpec, Fields, NamedTable, RecordKind, RecordRef } from './types';

export type FormInfo = { params: Record<string, string>; fields: Fields };

export type ActionRule =
	/** Changes no record. */
	| { class: 'local' }
	/** Replaces what a record says: the newer edit wins. */
	| { class: 'edits'; record: (f: FormInfo) => RecordRef; dueFirst?: boolean }
	/** Adds to the records, whatever else was added since. */
	| {
			class: 'adds';
			/** What it's worked out from, kept as it was. */
			basis?: (f: FormInfo) => BasisSpec;
			/** Turned down when this record is not as it was. */
			expects?: (f: FormInfo) => RecordRef;
			/** What it makes needs a name no other has. */
			named?: (f: FormInfo) => { table: NamedTable; name: string };
			/** Supplies of events whose day has come are taken first. */
			dueFirst?: boolean;
	  };

/** A field's first value, or ''. */
export const field = (f: FormInfo, name: string): string =>
	f.fields.find(([n]) => n === name)?.[1].trim() ?? '';

/** A posted form's fields, without its files. */
export const fieldsOf = (data: FormData): Fields =>
	[...data.entries()].filter((x): x is [string, string] => typeof x[1] === 'string');

const adds: ActionRule = { class: 'adds' };
const local: ActionRule = { class: 'local' };

const edits = (kind: RecordKind, id: (f: FormInfo) => string): ActionRule => ({
	class: 'edits',
	record: (f) => ({ kind, id: id(f) })
});
const page = (f: FormInfo) => f.params.id;
const posted = (name: string) => (f: FormInfo) => field(f, name);

/** Archive and restore, of the page's record or of the one the form names. */
const archived = (table: string, id: (f: FormInfo) => string = page) =>
	edits('archived', (f) => `${table}:${id(f)}`);
const named = (table: NamedTable, name: (f: FormInfo) => string = posted('name')): ActionRule => ({
	class: 'adds',
	named: (f) => ({ table, name: name(f) })
});
/** An amount typed in the unit the item is shown in, which the form doesn't say. */
const pageUnit = (f: FormInfo) => ({ items: [f.params.id] });
const settingsCard = (card: string) => edits('settings', () => card);

function recipeName(f: FormInfo): string {
	try {
		const name: unknown = JSON.parse(field(f, 'recipeJson')).name;
		return typeof name === 'string' ? name : '';
	} catch {
		return '';
	}
}

/** By `<route id>?/<action>`. */
export const RULES: Record<string, ActionRule> = {
	'/(app)/events/new?/default': adds,
	'/(app)/events/[id]/edit?/default': edits('event', page),
	'/(app)/events/[id]?/addSupply': adds,
	'/(app)/events/[id]?/editSupply': {
		class: 'edits',
		record: (f) => ({ kind: 'event-supply', id: field(f, 'supplyId') }),
		dueFirst: true
	},
	'/(app)/events/[id]?/removeSupply': {
		class: 'edits',
		record: (f) => ({ kind: 'event-supply', id: field(f, 'supplyId') }),
		dueFirst: true
	},
	'/(app)/events/[id]?/takeSupplies': { class: 'adds', dueFirst: true },
	'/(app)/events/[id]?/cameBack': { class: 'adds', dueFirst: true },
	'/(app)/events/[id]?/boothFee': adds,
	'/(app)/events/[id]?/setQty': edits(
		'event-menu-line',
		(f) => `${f.params.id}/${field(f, 'product')}`
	),
	'/(app)/events/[id]?/copyLast': adds,
	'/(app)/events/[id]?/till': adds,
	'/(app)/events/[id]?/archive': archived('events'),

	'/(app)/expenses/new?/default': adds,
	'/(app)/expenses/[id]?/void': adds,

	'/(app)/inventory/count?/save': {
		class: 'adds',
		basis: (f) => ({
			items: f.fields.flatMap(([n, v]) =>
				n.startsWith('count:') && v.trim() ? [n.slice('count:'.length)] : []
			)
		})
	},
	'/(app)/inventory/import?/preview': local,
	'/(app)/inventory/import?/confirm': adds,
	'/(app)/inventory/new?/default': named('items'),
	'/(app)/inventory/[id]/edit?/save': edits('item', page),
	'/(app)/inventory/[id]/edit?/measurePreview': local,
	'/(app)/inventory/[id]/edit?/changeMeasure': adds,
	'/(app)/inventory/[id]/edit?/archive': archived('items'),
	'/(app)/inventory/[id]/edit?/restore': archived('items'),
	// Only a package that lost its size takes one, once.
	'/(app)/inventory/[id]?/packageSize': { class: 'adds', basis: pageUnit },
	'/(app)/inventory/[id]?/addPackage': adds,
	'/(app)/inventory/[id]?/addVariant': {
		class: 'adds',
		basis: pageUnit,
		named: (f) => ({ table: 'item_variants', name: field(f, 'name') })
	},
	'/(app)/inventory/[id]?/editVariant': edits('item-variant', posted('variantId')),
	'/(app)/inventory/[id]?/archiveVariant': archived('item_variants', posted('variantId')),
	'/(app)/inventory/[id]?/restoreVariant': archived('item_variants', posted('variantId')),
	'/(app)/inventory/[id]?/archivePackage': archived('packages', posted('id')),
	'/(app)/inventory/[id]?/addBarcode': adds,
	'/(app)/inventory/[id]?/removeBarcode': adds,
	'/(app)/inventory/[id]?/opening': adds,
	'/(app)/inventory/[id]?/setCost': { class: 'adds', basis: pageUnit },
	'/(app)/inventory/[id]?/onHand': { class: 'adds', basis: pageUnit },
	'/(app)/inventory/[id]?/moveLot': adds,
	'/(app)/inventory/[id]?/countLot': adds,
	'/(app)/inventory/[id]?/toss': adds,
	'/(app)/inventory/[id]?/giveAway': adds,
	'/(app)/inventory/[id]?/returnLot': adds,
	'/(app)/inventory/[id]?/undoClose': adds,
	'/(app)/inventory/[id]?/void': adds,

	'/(app)/orders/new?/default': {
		class: 'adds',
		basis: (f) => ({
			order: {
				productIds: [
					...new Set(f.fields.flatMap(([n, v]) => (n === 'line.productId' && v ? [v] : [])))
				]
			}
		})
	},
	'/(app)/orders/[id]/edit?/default': edits('order', page),
	'/(app)/orders/[id]?/addExtra': adds,
	'/(app)/orders/[id]?/removeExtra': adds,
	'/(app)/orders/[id]?/status': edits('order-status', page),
	'/(app)/orders/[id]?/setAside': edits('order-line', posted('lineId')),
	'/(app)/orders/[id]?/batches': edits(
		'order-batches',
		(f) => `${f.params.id}/${field(f, 'recipeId')}`
	),
	'/(app)/orders/[id]?/pay': adds,
	'/(app)/orders/[id]?/voidPayment': adds,
	'/(app)/orders/[id]?/pickup': {
		class: 'adds',
		expects: (f) => ({ kind: 'order-items', id: f.params.id })
	},
	'/(app)/orders/[id]?/cancel': adds,

	'/(app)/package?/pack': {
		class: 'adds',
		basis: (f) => ({ products: [field(f, 'product')] })
	},
	'/(app)/package/[productId]?/pack': {
		class: 'adds',
		basis: (f) => ({ products: [f.params.productId] })
	},

	'/(app)/products/new?/default': named('products'),
	'/(app)/products/[id]/edit?/save': edits('product', page),
	'/(app)/products/[id]/edit?/removePhoto': edits('product', page),
	'/(app)/products/[id]/edit?/archive': archived('products'),
	'/(app)/products/[id]/edit?/restore': archived('products'),
	'/(app)/products/[id]?/forSale': edits('product-sale', page),
	'/(app)/products/[id]?/freeze': adds,
	'/(app)/products/[id]?/thaw': adds,
	'/(app)/products/[id]?/addStock': adds,
	'/(app)/products/[id]?/voidMove': adds,
	'/(app)/products/[id]?/counted': adds,

	'/(app)/recipes/new?/default': named('recipes', recipeName),
	'/(app)/recipes/[id]/edit?/default': edits('recipe', page),
	'/(app)/recipes/[id]?/photo': edits('recipe-photo', page),
	'/(app)/recipes/[id]?/removePhoto': edits('recipe-photo', page),
	'/(app)/recipes/[id]?/archive': archived('recipes'),
	'/(app)/recipes/[id]?/restore': archived('recipes'),

	'/(app)/reports/sales/booth?/till': adds,
	'/(app)/reports/sales/booth/[id]?/void': adds,
	'/(app)/reports/sales/booth/[id]?/event': edits('sale-event', page),

	'/(app)/sessions/pack/[id]?/void': adds,
	'/(app)/sessions/[id]?/void': adds,

	'/(app)/settings/business?/business': settingsCard('business'),
	'/(app)/settings/expenses?/barcodes': settingsCard('barcodes'),
	'/(app)/settings/money?/tax': settingsCard('tax'),
	'/(app)/settings/money?/cost': settingsCard('cost'),
	'/(app)/settings/security?/locks': settingsCard('locks'),
	'/(app)/settings/categories?/add': named('expense_categories'),
	'/(app)/settings/categories?/rename': edits('expense-category', posted('id')),
	'/(app)/settings/categories?/archive': archived('expense_categories', posted('id')),
	'/(app)/settings/categories?/restore': archived('expense_categories', posted('id')),
	'/(app)/settings/recipe-categories?/add': named('recipe_categories'),
	'/(app)/settings/recipe-categories?/rename': edits('recipe-category', posted('id')),
	'/(app)/settings/recipe-categories?/move': adds,
	'/(app)/settings/recipe-categories?/archive': archived('recipe_categories', posted('id')),
	'/(app)/settings/recipe-categories?/restore': archived('recipe_categories', posted('id')),
	'/(app)/settings/discounts?/addDiscount': adds,
	'/(app)/settings/discounts?/editDiscount': edits('discount', posted('id')),
	'/(app)/settings/discounts?/archiveDiscount': archived('saved_discounts', posted('id')),
	'/(app)/settings/discounts?/restoreDiscount': archived('saved_discounts', posted('id')),
	'/(app)/settings/discounts?/moveDiscount': adds,
	'/(app)/settings/payment-types?/addPayment': adds,
	'/(app)/settings/payment-types?/renamePayment': edits('payment-type', posted('id')),
	'/(app)/settings/payment-types?/archivePayment': archived('payment_types', posted('id')),
	'/(app)/settings/payment-types?/restorePayment': archived('payment_types', posted('id')),
	'/(app)/settings/payment-types?/movePayment': adds,

	'/make/[recipeId]?/move': adds,
	'/make/[recipeId]?/count': adds,
	'/make/[recipeId]?/toss': adds,
	'/make/[recipeId]/session?/save': {
		class: 'adds',
		basis: (f) => ({ recipes: [f.params.recipeId] })
	},

	'/sell?/reveal': local,
	'/sell/leftovers?/save': adds
};

export const ruleKey = (routeId: string, action: string): string => `${routeId}?/${action}`;
