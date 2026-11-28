import { error, fail } from '@sveltejs/kit';
import { heldText } from '../../../../lib/held-stock';
import { heldByProduct } from '../../../../lib/server/orders/set-aside';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { readPhotoUpload, removePhoto, savePhoto } from '../../../../lib/server/photos';
import {
	archiveProduct,
	getProduct,
	PRODUCT_COLORS,
	restoreProduct,
	setProductPhoto
} from '../../../../lib/server/products/products';
import { readProductForm, saveProductForm } from '../../../../lib/server/products/form';
import { lineChoices, productCost, productLines } from '../../../../lib/server/products/contents';
import { getSettings } from '../../../../lib/server/settings';
import { marginOf } from '../../../../lib/recipe-cost';
import { formatMoney, moneyInput, parseMoney } from '../../../../lib/money';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import {
	addStockByHand,
	freeze,
	listProductMovements,
	recordCount,
	stockByProduct,
	thaw,
	voidProductMovement
} from '../../../../lib/server/products/stock';
import { productMovements, products, writeOffs } from '../../../../lib/server/db/schema';
import { voidWriteOff } from '../../../../lib/server/selling/leftovers';
import { eq, inArray } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';

const MOVE_LABEL = {
	opening: 'Added by hand',
	pack: 'Packed',
	freeze: 'Frozen',
	thaw: 'Thawed',
	sale: 'Sold',
	write_off: 'Written off',
	purchase: 'Bought',
	count: 'Counted',
	order: 'Picked up (order)'
} as const;

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const movementText = (fresh: number, frozen: number) =>
	[fresh !== 0 ? `${signed(fresh)} fresh` : '', frozen !== 0 ? `${signed(frozen)} frozen` : '']
		.filter(Boolean)
		.join(', ');

const wholeNumber = (text: string) => (/^[0-9]+$/.test(text) ? Number(text) : NaN);

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const p = getProduct(db, params.id);
	if (!p) error(404, 'Product not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const timezone = s?.timezone ?? 'UTC';
	const st = stockByProduct(db).get(p.id) ?? { fresh: 0, frozen: 0, avgCostCents: 0 };
	const dateText = (ms: number) =>
		new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric' }).format(
			new Date(ms)
		);
	// Cost per pack comes from the contents and packaging; a product with no contents
	// (resale, hand-stocked) falls back to the average cost of what has been stocked.
	const pc = productCost(db, p.id);
	const packCost = pc ? pc.centsPerPack : st.avgCostCents;
	// The low-margin flag is checked here rather than with isLowMargin, which stays quiet on an
	// incomplete cost; a pack whose cost is partly known still flags when it is already too low.
	const margin = packCost > 0 ? marginOf(p.priceCents, packCost) : null;
	const lines = productLines(db, p.id);
	// Set when a sale or write-off took stock below zero; the Counted button clears it.
	const needsCount =
		db.select({ at: products.needsCountAt }).from(products).where(eq(products.id, p.id)).get()
			?.at != null;
	const history = listProductMovements(db, p.id, 20);
	// A write-off row reads as what happened: "Given away (Sample)", "Tossed (Spoiled)".
	const offIds = history.flatMap((m) => (m.writeOffId ? [m.writeOffId] : []));
	const offs = new Map(
		(offIds.length
			? db
					.select({ id: writeOffs.id, kind: writeOffs.kind, reason: writeOffs.reason })
					.from(writeOffs)
					.where(inArray(writeOffs.id, offIds))
					.all()
			: []
		).map((w) => [w.id, `${w.kind === 'tossed' ? 'Tossed' : 'Given away'} (${w.reason})`])
	);
	return {
		needsCount,
		// The count form starts from what the app thinks is there.
		count: { fresh: String(st.fresh), frozen: String(st.frozen) },
		product: {
			id: p.id,
			name: p.name,
			priceInput: moneyInput(p.priceCents),
			taxable: p.taxable,
			forSale: p.forSale,
			sortOrder: String(p.sortOrder),
			color: p.color ?? '',
			archived: p.archived,
			hasPhoto: p.photo !== null
		},
		stock: {
			summary: `Fresh ${st.fresh} · Frozen ${st.frozen}${heldText(heldByProduct(db).get(p.id) ?? 0)} · Average cost ${money(st.avgCostCents)}`,
			history: history.map((m) => ({
				id: m.id,
				packId: m.packId,
				// Hand entries and write-offs void here; packs, sales and purchases through their record.
				voidable: m.type !== 'pack' && m.packId === null && !m.fromRecord,
				text: `${dateText(m.occurredAt)} - ${(m.writeOffId && offs.get(m.writeOffId)) || MOVE_LABEL[m.type]}: ${movementText(m.freshDelta, m.frozenDelta)}${
					m.unitCostCents !== null ? ` at ${money(m.unitCostCents)} each` : ''
				}`
			}))
		},
		colors: PRODUCT_COLORS,
		...lineChoices(db),
		lines: lines.map((l) => ({
			key: l.id,
			kind: l.kind,
			itemId: l.itemId,
			amount: l.amountText,
			unit: l.unit
		})),
		hasContents: pc !== null,
		costIncomplete: pc?.incomplete ?? false,
		costText: packCost > 0 ? money(packCost) : null,
		marginText: margin ? money(margin.marginCents) : null,
		marginPercentText:
			margin && margin.marginPercent !== null ? `${Math.round(margin.marginPercent)}%` : null,
		lowMargin:
			margin !== null &&
			margin.marginPercent !== null &&
			margin.marginPercent < (s?.marginWarningPercent ?? 30)
	};
};

type StockAction = 'freeze' | 'thaw' | 'addStock' | 'voidMove' | 'counted';

/** Runs a stock write and reports success, or the field errors for the form that sent it. */
function stockAction(
	stock: StockAction,
	run: (data: FormData, id: string, userId: string | null) => void
) {
	return async ({
		request,
		params,
		locals
	}: {
		request: Request;
		params: { id: string };
		locals: App.Locals;
	}) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		try {
			run(await request.formData(), params.id, locals.user?.id ?? null);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { stock, fields: e.fields });
			throw e;
		}
		return { stock, saved: true };
	};
}

const text = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

export const actions: Actions = {
	freeze: stockAction('freeze', (data, productId, userId) =>
		freeze(getDb(), {
			productId,
			qty: wholeNumber(text(data, 'qty')),
			occurredAt: Date.now(),
			userId
		})
	),
	thaw: stockAction('thaw', (data, productId, userId) =>
		thaw(getDb(), {
			productId,
			qty: wholeNumber(text(data, 'qty')),
			occurredAt: Date.now(),
			userId
		})
	),
	addStock: stockAction('addStock', (data, productId, userId) => {
		const errors: Record<string, string> = {};
		const qty = wholeNumber(text(data, 'qty'));
		if (!(qty >= 1)) errors.qty = 'Quantity must be a whole number of 1 or more';
		let unitCostCents = 0;
		try {
			const c = parseMoney(text(data, 'cost'));
			if (c === null) errors.unitCost = 'Enter what each one cost';
			else unitCostCents = c;
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
			errors.unitCost = e.message;
		}
		let occurredAt = Date.now();
		try {
			occurredAt = parseOccurredAt(text(data, 'date'), getSettings(getDb())?.timezone ?? 'UTC');
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		if (Object.keys(errors).length) throw new ValidationError(errors);
		addStockByHand(getDb(), {
			productId,
			qty,
			unitCostCents,
			frozen: data.get('frozen') === 'on',
			occurredAt,
			userId
		});
	}),
	voidMove: stockAction('voidMove', (data, productId) => {
		const db = getDb();
		const id = text(data, 'id');
		const row = db
			.select({ productId: productMovements.productId, writeOffId: productMovements.writeOffId })
			.from(productMovements)
			.where(eq(productMovements.id, id))
			.get();
		// A write-off (a giveaway or a toss) is voided whole, so a wrong End of day can be repaired.
		if (row?.writeOffId && row.productId === productId) {
			try {
				voidWriteOff(db, row.writeOffId, text(data, 'reason'), Date.now());
			} catch (e) {
				if (e instanceof ValidationError && e.fields.writeOff)
					throw new ValidationError({ movement: e.fields.writeOff });
				throw e;
			}
			return;
		}
		voidProductMovement(db, id, text(data, 'reason'), Date.now(), { productId });
	}),
	/** A count: stock becomes what was counted, at no cost, and Needs a count clears. */
	counted: stockAction('counted', (data, productId, userId) =>
		recordCount(getDb(), {
			productId,
			fresh: wholeNumber(text(data, 'fresh')),
			frozen: wholeNumber(text(data, 'frozen')),
			occurredAt: Date.now(),
			userId
		})
	),
	photo: async ({ request, params }) => {
		const db = getDb();
		if (!getProduct(db, params.id)) error(404, 'Product not found');
		try {
			const file = savePhoto('product', params.id, await readPhotoUpload(await request.formData()));
			setProductPhoto(db, params.id, file);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { photoError: e.fields.photo });
			throw e;
		}
		return { photoSaved: true };
	},
	removePhoto: ({ params }) => {
		const db = getDb();
		const p = getProduct(db, params.id);
		if (!p) error(404, 'Product not found');
		if (p.photo) removePhoto(p.photo);
		setProductPhoto(db, params.id, null);
		return { photoRemoved: true };
	},
	save: async ({ request, params }) => {
		const db = getDb();
		if (!getProduct(db, params.id)) error(404, 'Product not found');
		const values = readProductForm(await request.formData());
		try {
			saveProductForm(db, values, params.id);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		return { ok: true };
	},
	archive: ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		archiveProduct(getDb(), params.id);
		return { ok: true };
	},
	restore: ({ params }) => {
		if (!getProduct(getDb(), params.id)) error(404, 'Product not found');
		restoreProduct(getDb(), params.id);
		return { ok: true };
	}
};
