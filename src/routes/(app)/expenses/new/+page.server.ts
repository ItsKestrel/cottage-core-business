import { fail, redirect } from '@sveltejs/kit';
import { and, gte, isNotNull, isNull } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { events, expenses, productLines } from '../../../../lib/core/db/schema';
import { ValidationError } from '../../../../lib/core/errors';
import { listExpenseCategories } from '../../../../lib/core/expenses/categories';
import {
	getExpense,
	lastPrices,
	recordExpense,
	type ExpenseDetail,
	type ExpenseInput,
	type OtherLineInput,
	type ResaleLineInput,
	type StockLineInput
} from '../../../../lib/core/expenses/expenses';
import { listPayees } from '../../../../lib/core/expenses/payees';
import { MAX_RECEIPT_BYTES } from '../../../../lib/core/expenses/receipts';
import { barcodeMap } from '../../../../lib/core/inventory/barcodes';
import { str } from '../../../../lib/core/inventory/form';
import {
	listItems,
	listPackages,
	nameKey,
	type BoughtKind,
	type Item
} from '../../../../lib/core/inventory/items';
import { getEvent } from '../../../../lib/core/events/events';
import { getOrder, listOrders, orderTitle } from '../../../../lib/core/orders/orders';
import { listProducts } from '../../../../lib/core/products/products';
import { getSettings } from '../../../../lib/core/settings';
import { businessDate, ymdText } from '../../../../lib/dates';
import { addDays } from '../../../../lib/month-grid';
import { dayText } from '../../../../lib/order-text';
import { moneyInput, parseMoney } from '../../../../lib/money';
import { UNITS, fromBase, unitsFor, type UnitId } from '../../../../lib/units';
import type { LineDraft } from './lines';
import type { Actions, PageServerLoad } from './$types';
import { flatMapSeq } from '../../../../lib/core/async';
import { serverFiles } from '../../../../lib/server/files';
import { runExclusive } from '../../../../lib/core/db/lock';

const PAYMENT_METHODS = ['Cash', 'Card', 'Check', 'Bank transfer'];
const LINES_ERROR = 'Something went wrong with the items - try again';

function todayIn(timeZone: string): string {
	const d = businessDate(new Date(), timeZone);
	return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

/** The defaults, then any other method used before, each once whatever its case. */
function paymentMethods(db: AppDb): string[] {
	const used = db
		.selectDistinct({ m: expenses.paymentMethod })
		.from(expenses)
		.where(isNotNull(expenses.paymentMethod))
		.all()
		.map((r) => r.m!)
		.sort((a, b) => a.localeCompare(b, 'en'));
	const out = [...PAYMENT_METHODS];
	const seen = new Set(out.map(nameKey));
	for (const m of used) {
		if (seen.has(nameKey(m))) continue;
		seen.add(nameKey(m));
		out.push(m);
	}
	return out;
}

type Prefill = {
	/** What it was for: 'event:<id>', 'order:<id>' or ''. */
	for: string;
	spentOn: string;
	amount: string;
	categoryId: string;
	payee: string;
	paymentMethod: string;
	note: string;
	adjustment: string;
	lines: LineDraft[];
};

/** An earlier expense (voided or not) in the form's shape, keeping its date. */
function prefillFrom(e: ExpenseDetail): Prefill {
	// A simple expense is stored as one 'other' line with no description.
	const simple = e.lines.length === 1 && e.lines[0].kind === 'other' && !e.lines[0].description;
	return {
		for: e.eventId ? `event:${e.eventId}` : e.orderId ? `order:${e.orderId}` : '',
		spentOn: e.spentOn,
		amount: moneyInput(e.amountCents),
		categoryId: simple ? e.lines[0].categoryId : '',
		payee: e.payee.name,
		paymentMethod: e.paymentMethod ?? '',
		note: e.note ?? '',
		adjustment: e.adjustmentCents ? moneyInput(e.adjustmentCents) : '',
		lines: simple
			? []
			: e.lines.map((l): LineDraft =>
					l.kind === 'resale'
						? {
								kind: 'resale',
								productId: l.productId ?? '',
								count: String(l.count ?? 1),
								price: moneyInput(l.priceEachCents ?? 0)
							}
						: l.kind === 'stock'
							? {
									kind: 'stock',
									itemId: l.itemId ?? undefined,
									packageId: l.packageId ?? undefined,
									count: String(l.count ?? 1),
									price: moneyInput(l.priceEachCents ?? 0)
								}
							: {
									kind: 'other',
									description: l.description ?? '',
									categoryId: l.categoryId,
									amount: moneyInput(l.lineCents)
								}
				)
	};
}

type ForOption = { value: string; label: string };

/**
 * What an expense can be for: events from the last 30 days on, soonest first, and open orders by
 * due date. `keep` (a copied or corrected expense's tag) is offered even when out of range.
 */
async function forOptions(db: AppDb, today: string, keep: string) {
	const eventLabel = (e: { name: string; date: string }) => `${e.name} · ${dayText(e.date)}`;
	const orderLabel = (o: { number: number; customerName: string; dueDate: string }) =>
		`${orderTitle(o)} · ${dayText(o.dueDate)}`;
	const evs: ForOption[] = db
		.select()
		.from(events)
		.where(and(isNull(events.archivedAt), gte(events.date, addDays(today, -30))))
		.all()
		.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
		.map((e) => ({ value: `event:${e.id}`, label: eventLabel(e) }));
	const ords: ForOption[] = (await listOrders(db, { status: 'open', today })).map((o) => ({
		value: `order:${o.id}`,
		label: orderLabel(o)
	}));
	const [kind, id] = keep.split(':');
	if (kind === 'event' && !evs.some((o) => o.value === keep)) {
		const e = await getEvent(db, id);
		if (e) evs.unshift({ value: keep, label: eventLabel(e) });
	}
	if (kind === 'order' && !ords.some((o) => o.value === keep)) {
		const o = await getOrder(db, id, today);
		if (o) ords.unshift({ value: keep, label: orderLabel(o) });
	}
	return { events: evs, orders: ords };
}

/** 'event:<id>' or 'order:<id>' as the expense's tag; anything else is no tag. */
function forIds(v: string): { eventId: string | null; orderId: string | null } {
	const [kind, id] = v.split(':');
	return {
		eventId: kind === 'event' && id ? id : null,
		orderId: kind === 'order' && id ? id : null
	};
}

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const today = todayIn(s?.timezone ?? 'UTC');
		const items = (await listItems(db)).filter(
			(i): i is Item & { kind: BoughtKind } => i.kind !== 'made'
		);
		const withContents = new Set(
			db
				.selectDistinct({ id: productLines.productId })
				.from(productLines)
				.all()
				.map((r) => r.id)
		);
		const from = url.searchParams.get('from');
		const source = from ? await getExpense(db, from) : null;
		return {
			today,
			currency: s?.currency ?? 'USD',
			categories: (await listExpenseCategories(db)).map((c) => ({ id: c.id, name: c.name })),
			payees: (await listPayees(db)).map((p) => ({ ...p, key: nameKey(p.name) })),
			paymentMethods: paymentMethods(db),
			items: items.map((i) => ({
				id: i.id,
				name: i.name,
				kind: i.kind,
				// The item's own unit first, so a new size defaults to it.
				units: [i.displayUnit, ...unitsFor(i).filter((u) => u !== i.displayUnit)].map((u) => ({
					id: u,
					label: UNITS[u].label
				}))
			})),
			packages: await flatMapSeq(items, async (i) =>
				(await listPackages(db, i.id)).map((p) => ({
					id: p.id,
					itemId: p.itemId,
					label: p.label,
					needsSize: p.needsSize,
					// The size in the item's own unit, for the price per unit ("$4.12/lb").
					size: p.needsSize ? null : fromBase(p.sizeBase, i.displayUnit, i),
					unit: UNITS[i.displayUnit].label
				}))
			),
			// Products you only buy and resell: the ones with no content lines.
			// A correction keeps the products its lines bought, even one archived since.
			products: (await listProducts(db, { includeArchived: true }))
				.filter(
					(p) =>
						!withContents.has(p.id) &&
						(!p.archived || (source?.lines ?? []).some((l) => l.productId === p.id))
				)
				.map((p) => ({ id: p.id, name: p.archived ? `${p.name} (archived)` : p.name })),
			prices: await lastPrices(db),
			barcodes: await barcodeMap(db),
			lookupEnabled: s?.barcodeLookup ?? false,
			prefill: source ? prefillFrom(source) : null,
			forOptions: await forOptions(db, today, source ? prefillFrom(source).for : ''),
			// "Correct this expense": saving voids this one in the same step.
			replacing:
				source && !source.voided && url.searchParams.get('replace') === '1'
					? {
							id: source.id,
							date: ymdText(source.spentOn),
							payeeName: source.payee.name,
							// Dated ahead (a booth fee paid before its event): the date may stay in the future.
							future: source.spentOn > today
						}
					: null
		};
	});

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || isStr(v);

function isDraft(v: unknown): v is LineDraft {
	if (!isObj(v)) return false;
	if (v.kind === 'resale') return isStr(v.productId) && isStr(v.count) && isStr(v.price);
	if (v.kind === 'other') return isStr(v.description) && isStr(v.categoryId) && isStr(v.amount);
	if (v.kind !== 'stock') return false;
	const { newItem, newPackage } = v;
	return (
		optStr(v.itemId) &&
		optStr(v.packageId) &&
		isStr(v.count) &&
		isStr(v.price) &&
		(v.barcodes === undefined || Array.isArray(v.barcodes)) &&
		(newItem === undefined || (isObj(newItem) && isStr(newItem.name) && isStr(newItem.kind))) &&
		(newPackage === undefined ||
			(isObj(newPackage) && isStr(newPackage.size) && isStr(newPackage.unit)))
	);
}

/** Blank or anything that is not a number becomes NaN, which the service rejects. */
const number = (s: string) => (s.trim() === '' ? NaN : Number(s));

/** Parses typed money, recording a RangeError under `field`; NaN makes the service refuse the save. */
function money(
	text: string,
	field: string,
	fields: Record<string, string>,
	opts: { allowNegative?: boolean; blank: number }
): number {
	try {
		return parseMoney(text, opts) ?? opts.blank;
	} catch (e) {
		if (!(e instanceof RangeError)) throw e;
		fields[field] = e.message;
		return NaN;
	}
}

/** Keeps at most 10 strings of at most 64 characters; anything else is dropped. */
function cleanBarcodes(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	return v.filter((c): c is string => isStr(c) && c.length <= 64).slice(0, 10);
}

function toLine(
	d: LineDraft,
	i: number,
	fields: Record<string, string>
): StockLineInput | OtherLineInput | ResaleLineInput {
	if (d.kind === 'other') {
		return {
			kind: 'other',
			description: d.description,
			categoryId: d.categoryId,
			amountCents: money(d.amount, `lines.${i}.amount`, fields, { blank: NaN })
		};
	}
	if (d.kind === 'resale') {
		return {
			kind: 'resale',
			productId: d.productId,
			count: number(d.count),
			priceEachCents: money(d.price, `lines.${i}.price`, fields, { blank: NaN })
		};
	}
	return {
		kind: 'stock',
		itemId: d.itemId || undefined,
		newItem: d.newItem
			? {
					name: d.newItem.name,
					// The service rejects anything that is not a kind.
					itemKind: d.newItem.kind as BoughtKind
				}
			: undefined,
		packageId: d.packageId || undefined,
		barcodes: cleanBarcodes(d.barcodes),
		newPackage: d.newPackage
			? { size: number(d.newPackage.size), unit: d.newPackage.unit as UnitId }
			: undefined,
		count: number(d.count),
		priceEachCents: money(d.price, `lines.${i}.price`, fields, { blank: NaN })
	};
}

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const values = {
				spentOn: str(data, 'spentOn'),
				amount: str(data, 'amount'),
				categoryId: str(data, 'categoryId'),
				payee: str(data, 'payee'),
				paymentMethod: str(data, 'paymentMethod'),
				note: str(data, 'note'),
				adjustment: str(data, 'adjustment'),
				linesJson: str(data, 'linesJson'),
				replaces: str(data, 'replaces'),
				replaceReason: str(data, 'replaceReason'),
				for: str(data, 'for')
			};
			const fields: Record<string, string> = {};
			const refuse = (errors: Record<string, string>) => fail(400, { fields: errors, values });

			let drafts: LineDraft[] = [];
			try {
				const parsed: unknown = values.linesJson ? JSON.parse(values.linesJson) : [];
				if (!Array.isArray(parsed) || !parsed.every(isDraft)) throw new SyntaxError();
				drafts = parsed;
			} catch {
				return refuse({ lines: LINES_ERROR });
			}

			// Check the size before reading, so an oversized photo never fills memory.
			const file = data.get('receipt');
			let receipt: Uint8Array | null = null;
			if (file instanceof File && file.size > 0) {
				if (file.size > MAX_RECEIPT_BYTES)
					return refuse({ receipt: 'Photo must be 10 MB or less' });
				receipt = new Uint8Array(await file.arrayBuffer());
			}

			// A blank amount with lines means "the items total"; without lines it is 0, which the service refuses.
			const input: ExpenseInput = {
				spentOn: values.spentOn,
				amountCents:
					drafts.length > 0 && values.amount.trim() === ''
						? null
						: money(values.amount, 'amount', fields, { blank: 0 }),
				categoryId: values.categoryId || null,
				payee: values.payee,
				paymentMethod: values.paymentMethod,
				note: values.note,
				adjustmentCents: money(values.adjustment, 'adjustment', fields, {
					allowNegative: true,
					blank: 0
				}),
				lines: drafts.map((d, i) => toLine(d, i, fields)),
				receipt,
				userId: locals.user?.id ?? null,
				replaces: values.replaces
					? { id: values.replaces, reason: values.replaceReason }
					: undefined,
				...forIds(values.for)
			};

			const db = getDb();
			const s = await getSettings(db);
			let saved: Awaited<ReturnType<typeof recordExpense>>;
			try {
				// Any money that failed to parse is NaN here, so this throws rather than saves.
				saved = await recordExpense(db, serverFiles(), input, {
					timeZone: s?.timezone ?? 'UTC'
				});
			} catch (e) {
				if (e instanceof ValidationError) return refuse({ ...e.fields, ...fields });
				throw e;
			}
			const { sessions, packs, sales, orders } = saved.cascade;
			const recosted =
				sessions + packs + sales + orders > 0
					? `&sessions=${sessions}&packs=${packs}&sales=${sales}&orders=${orders}`
					: '';
			redirect(303, `/expenses/${saved.id}?saved=1${recosted}`);
		});
	}
};
