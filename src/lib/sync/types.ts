import type { MadeIds } from '../core/action-scope';
import type { FileArea } from '../core/files';
import type { SyncOp } from '../sync-ops';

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

/**
 * What an add was worked out from: recipes with those they link to, products' contents, prices, and
 * the units of items whose amounts were typed in them.
 */
export type BasisSpec = {
	recipes?: string[];
	products?: string[];
	order?: { productIds: string[] };
	items?: string[];
};
/** The rows themselves, by table. */
export type Basis = { spec: BasisSpec; rows: Record<string, Record<string, unknown>[]> };

type Common = {
	id: string;
	/** When it was done, by the device's clock. */
	at: number;
	/** SYNC_VERSION of the app that did it. */
	version: number;
	/** The ids it gave the records it made. */
	made: MadeIds;
};
/** Something done on a device, to be done again on the server. */
export type DeviceAction = Common &
	(
		| {
				kind: 'form';
				url: string;
				fields: Fields;
				/** Sent apart (see `upload`). */
				files: { field: string; name: string; type: string }[];
				/** What an edit, or a pickup, was looking at. */
				before?: RecordForm | null;
				basis?: Basis;
		  }
		| { kind: 'sell'; op: SyncOp }
		| { kind: 'due-supplies'; today: string }
	);

export type NamedTable =
	'items' | 'item_variants' | 'products' | 'recipes' | 'recipe_categories' | 'expense_categories';

/** Recorded, with something to know: a made item is now short. */
export type Notice = { kind: 'short'; name: string; byText: string };
/** The other version of a record: what it says, when and by whom it was last edited. */
export type Edited = { form: RecordForm | null; at: number | null; byName: string | null };
export type Answer = { id: string } & (
	| { outcome: 'applied'; notices: Notice[]; replaced?: Edited }
	| {
			outcome: 'turned-down';
			reason: 'refused' | 'name-taken' | 'record-changed' | 'gone' | 'unexpected';
			messages: string[];
			/** The record that has the name already. */
			match?: { table: NamedTable; id: string; name: string };
			theirs?: Edited;
	  }
	| { outcome: 'newer-edit'; theirs: Edited }
	/** It needs something that's waiting for the person to look at. */
	| { outcome: 'held' }
);
/** What is waiting for the person to look at: records made only on the device, and lost edits. */
export type Held = { ids: string[]; records: RecordRef[] };

/** What actions hold. Goes up when that changes; see `upgradeAction`. */
export const SYNC_VERSION = 1;

/** Both sides must be the same version of the app to sync. */
export type SyncVersion = {
	/** The newest database change. */
	migration: number;
	/** SYNC_VERSION. */
	actions: number;
};
/** Enough of a business to choose between two. */
export type Summary = {
	businessName: string;
	items: number;
	recipes: number;
	orders: number;
	sales: number;
	/** When something was last entered. */
	latestAt: number | null;
	/** Nothing entered yet beyond the lists every new business starts with. */
	empty: boolean;
};
export type ConnectRequest = {
	username: string;
	password: string;
	deviceId: string;
	label: string;
	version: SyncVersion;
};
export type ConnectAnswer = {
	/** For the Authorization header of everything else. */
	token: string;
	/** Which copy of the records this is. New after a restore. */
	identity: string;
	/** Whose records these are. The same after a restore. */
	business: string;
	user: { id: string; displayName: string };
	summary: Summary;
};
/** Why a sync request was refused. */
export type RefusalCode =
	'sign-in' | 'wait' | 'access' | 'https' | 'disconnected' | 'version' | 'restored' | 'bad-request';

/** The most actions one request may send. */
export const MAX_ACTIONS = 100;
export type SendRequest = {
	version: SyncVersion;
	identity: string;
	/** The device's clock now, to tell how far it's off. */
	clock: number;
	held: Held;
	/** "Same one": the device's record `from` is the server's `to`. */
	matches: { from: string; to: string }[];
	actions: DeviceAction[];
};
export type SendAnswer = {
	/** For the first actions, in order. */
	answers: Answer[];
	/** The rest weren't done: send them again later. */
	stopped: boolean;
	/** Stopped for a file that hasn't arrived. */
	missing?: { action: string; field: string };
};

/** A row, by table and its key as a JSON array. */
export type RowRef = { table: string; key: string };
/** `row` is null when it's gone. */
export type ReceivedRow = RowRef & { row: Record<string, unknown> | null };
/** Enough of a person to say who made something. */
export type Person = { id: string; displayName: string; active: boolean };
export type Received = {
	/** Ask from here next time. */
	upTo: number;
	rows: ReceivedRow[];
	people: Person[];
};
export type FileInfo = { area: FileArea; name: string; size: number; sha256: string };
export type ReceiveAnswer = (Received & { files: FileInfo[] }) | { full: true };
