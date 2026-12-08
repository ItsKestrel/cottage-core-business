import type { Discount, TaxSetup } from './sale-math';

/** Shared by the device queue and POST /sell/sync. No server imports. */

export type DeviceSaleLine =
	| {
			kind: 'product';
			productId: string;
			qty: number;
			listPriceCents: number;
			taxable: boolean;
			discount: Discount | null;
	  }
	| {
			kind: 'other';
			description: string;
			amountCents: number;
			taxable: boolean;
			discount: Discount | null;
	  };

export type SyncOp =
	| {
			kind: 'sale';
			id: string;
			occurredAt: number;
			eventId: string | null;
			paymentTypeId: string;
			cashReceivedCents: number | null;
			saleDiscount: Discount | null;
			tax: TaxSetup;
			lines: DeviceSaleLine[];
	  }
	| {
			kind: 'giveaway';
			id: string;
			occurredAt: number;
			eventId: string | null;
			lines: { productId: string; qty: number }[];
	  }
	// `at`: device time the Undo was tapped. Optional: undos queued before it existed have none.
	| { kind: 'undo'; id: string; saleId: string; at?: number }
	| { kind: 'undoGiveaway'; id: string; giveawayId: string; at?: number }
	// An event started on the selling screen. `id` is both the op's and the event's; `date` is
	// the device's business day, YYYY-MM-DD.
	| { kind: 'event'; id: string; name: string; date: string; createdAt: number }
	// The till's starting cash or closing count. `day` is the device's business day (the till's
	// when there is no event); `at` is when it was entered, so a later entry wins.
	| {
			kind: 'till';
			id: string;
			eventId: string | null;
			day: string;
			field: 'start' | 'counted';
			cents: number;
			at: number;
	  };

export type SyncResult = { id: string; status: 'ok' | 'rejected' | 'retry'; message?: string };

/** The most ops one sync post may carry. */
export const MAX_OPS = 100;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const strOrNull = (v: unknown): v is string | null => v === null || isStr(v);

/** A discount's shape, or undefined when it is not one. */
function discountOf(v: unknown): Discount | null | undefined {
	if (v === null) return null;
	if (!isObj(v)) return undefined;
	if (v.kind === 'percent' && isNum(v.bps)) return { kind: 'percent', bps: v.bps };
	if (v.kind === 'amount' && isNum(v.cents)) return { kind: 'amount', cents: v.cents };
	return undefined;
}

function lineOf(v: unknown): DeviceSaleLine | null {
	if (!isObj(v)) return null;
	const discount = discountOf(v.discount);
	if (discount === undefined || !isBool(v.taxable)) return null;
	if (v.kind === 'product') {
		if (!isStr(v.productId) || !isNum(v.qty) || !isNum(v.listPriceCents)) return null;
		return {
			kind: 'product',
			productId: v.productId,
			qty: v.qty,
			listPriceCents: v.listPriceCents,
			taxable: v.taxable,
			discount
		};
	}
	if (v.kind === 'other') {
		if (!isStr(v.description) || !isNum(v.amountCents)) return null;
		return {
			kind: 'other',
			description: v.description,
			amountCents: v.amountCents,
			taxable: v.taxable,
			discount
		};
	}
	return null;
}

/** An undo's tap time when it has a usable one; otherwise the server times it by its own clock. */
const atOf = (raw: Obj): { at?: number } =>
	isNum(raw.at) && Number.isFinite(raw.at) ? { at: raw.at } : {};

/** Shape check only (types of fields); value rules stay in recordSale. Null when malformed. */
export function parseOp(raw: unknown): SyncOp | null {
	if (!isObj(raw) || !isStr(raw.id)) return null;
	const id = raw.id;
	switch (raw.kind) {
		case 'sale': {
			const saleDiscount = discountOf(raw.saleDiscount);
			const tax = raw.tax;
			if (
				!isNum(raw.occurredAt) ||
				!strOrNull(raw.eventId) ||
				!isStr(raw.paymentTypeId) ||
				!(raw.cashReceivedCents === null || isNum(raw.cashReceivedCents)) ||
				saleDiscount === undefined ||
				!isObj(tax) ||
				!isStr(tax.mode) ||
				!isNum(tax.rateBps) ||
				!Array.isArray(raw.lines)
			)
				return null;
			const lines = raw.lines.map(lineOf);
			if (lines.some((l) => l === null)) return null;
			return {
				kind: 'sale',
				id,
				occurredAt: raw.occurredAt,
				eventId: raw.eventId,
				paymentTypeId: raw.paymentTypeId,
				cashReceivedCents: raw.cashReceivedCents,
				saleDiscount,
				// The mode's value is checked by recordSale.
				tax: { mode: tax.mode as TaxSetup['mode'], rateBps: tax.rateBps },
				lines: lines as DeviceSaleLine[]
			};
		}
		case 'giveaway': {
			if (!isNum(raw.occurredAt) || !strOrNull(raw.eventId) || !Array.isArray(raw.lines))
				return null;
			const lines: { productId: string; qty: number }[] = [];
			for (const l of raw.lines) {
				if (!isObj(l) || !isStr(l.productId) || !isNum(l.qty)) return null;
				lines.push({ productId: l.productId, qty: l.qty });
			}
			return { kind: 'giveaway', id, occurredAt: raw.occurredAt, eventId: raw.eventId, lines };
		}
		case 'undo':
			return isStr(raw.saleId) ? { kind: 'undo', id, saleId: raw.saleId, ...atOf(raw) } : null;
		case 'undoGiveaway':
			return isStr(raw.giveawayId)
				? { kind: 'undoGiveaway', id, giveawayId: raw.giveawayId, ...atOf(raw) }
				: null;
		case 'event':
			// The name and date rules are createEvent's.
			return isStr(raw.name) && isStr(raw.date) && isNum(raw.createdAt)
				? { kind: 'event', id, name: raw.name, date: raw.date, createdAt: raw.createdAt }
				: null;
		case 'till':
			// The amount and day rules are setTill's.
			return strOrNull(raw.eventId) &&
				isStr(raw.day) &&
				(raw.field === 'start' || raw.field === 'counted') &&
				isNum(raw.cents) &&
				isNum(raw.at)
				? {
						kind: 'till',
						id,
						eventId: raw.eventId,
						day: raw.day,
						field: raw.field,
						cents: raw.cents,
						at: raw.at
					}
				: null;
		default:
			return null;
	}
}
