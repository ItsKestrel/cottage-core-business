import type { FileArea } from '../core/files';

/** A form as posted: names and values in order, files apart. */
export type Fields = [name: string, value: string][];

/** What an edit changes. Everything else an action does only adds to the records. */
export type RecordKind =
	| 'recipe'
	| 'recipe-photo'
	| 'order'
	/** What a pickup takes out of stock: an order's lines alone. */
	| 'order-items'
	| 'order-status'
	/** id: `<order id>/<recipe id>` */
	| 'order-batches'
	/** How many of a line are set aside. */
	| 'order-line'
	| 'item'
	| 'item-variant'
	/** The product with its photo. */
	| 'product'
	| 'product-sale'
	| 'event'
	/** id: `<event id>/<product id>` */
	| 'event-menu-line'
	| 'event-supply'
	/** The event a sale counts toward. */
	| 'sale-event'
	| 'expense-category'
	| 'recipe-category'
	| 'payment-type'
	| 'discount'
	/** id: a Settings card */
	| 'settings'
	/** Whether a record is archived. id: `<table>:<id>` */
	| 'archived';

export type RecordRef = { kind: RecordKind; id: string };

/**
 * The form that would save a record exactly as it is: where to post it and what. `photo` is the
 * picture it has, posted as the `photo` file.
 */
export type RecordForm = {
	url: string;
	fields: Fields;
	photo?: { area: FileArea; name: string; sha256: string };
	/** An archived record isn't edited until it's restored. */
	archived?: true;
};

/** What an add was worked out from: recipes with those they link to, products' contents, prices. */
export type BasisSpec = {
	recipes?: string[];
	products?: string[];
	order?: { productIds: string[] };
};
/** The rows themselves, by table. */
export type Basis = { spec: BasisSpec; rows: Record<string, Record<string, unknown>[]> };
