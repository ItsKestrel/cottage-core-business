import { error, fail } from '@sveltejs/kit';
import { heldByProduct } from '../../../../lib/core/orders/set-aside';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import {
	getProduct,
	PRODUCT_COLORS,
	setProductForSale
} from '../../../../lib/core/products/products';
import {
	productCost,
	productCostLines,
	productLines
} from '../../../../lib/core/products/contents';
import { getSettings } from '../../../../lib/core/settings';
import { marginOf } from '../../../../lib/recipe-cost';
import { UNITS } from '../../../../lib/units';
import { formatMoney, moneyInput, parseMoney } from '../../../../lib/money';
import { parseOccurredAt } from '../../../../lib/core/inventory/form';
import {
	addStockByHand,
	freeze,
	listProductMovements,
	recordCount,
	stockByProduct,
	thaw,
	voidProductMovement
} from '../../../../lib/core/products/stock';
import { productMovements, products, writeOffs } from '../../../../lib/core/db/schema';
import { voidWriteOff } from '../../../../lib/core/selling/leftovers';
import { eq, inArray } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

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

export const load: PageServerLoad = ({ params, url }) =>
	runExclusive(async () => {
		const db = getDb();
		const p = await getProduct(db, params.id);
		if (!p) error(404, 'Product not found');
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
		const timezone = s?.timezone ?? 'UTC';
		const st = (await stockByProduct(db)).get(p.id) ?? { fresh: 0, frozen: 0, avgCostCents: 0 };
		const dateText = (ms: number) =>
			new Intl.DateTimeFormat('en-US', {
				timeZone: timezone,
				month: 'short',
				day: 'numeric'
			}).format(new Date(ms));
		// Cost per pack comes from the contents and packaging; a product with no contents
		// (resale, hand-stocked) falls back to the average cost of what has been stocked.
		const pc = await productCost(db, p.id);
		const packCost = pc ? pc.centsPerPack : st.avgCostCents;
		// The low-margin flag is checked here rather than with isLowMargin, which stays quiet on an
		// incomplete cost; a pack whose cost is partly known still flags when it is already too low.
		const margin = packCost > 0 ? marginOf(p.priceCents, packCost) : null;
		const lines = await productLines(db, p.id);
		// Set when a sale or write-off took stock below zero; the Counted button clears it.
		const needsCount =
			db.select({ at: products.needsCountAt }).from(products).where(eq(products.id, p.id)).get()
				?.at != null;
		const tabParam = url.searchParams.get('tab');
		const tab = tabParam === 'stock' || tabParam === 'history' ? tabParam : 'overview';
		const lineCosts = new Map((await productCostLines(db, p.id)).map((c) => [c.lineId, c.cents]));
		const contentLines = lines.filter((l) => l.kind === 'content');
		// Contents first, then packaging, each with its share of the cost.
		const contents = [...contentLines, ...lines.filter((l) => l.kind === 'packaging')].map((l) => {
			const cents = lineCosts.get(l.id) ?? null;
			const unit = l.unit === 'each' ? '' : `${UNITS[l.unit].label} `;
			return {
				text: `${l.amountText} ${unit}${l.itemName}`,
				costText: cents === null ? '—' : money(cents)
			};
		});
		const history = await listProductMovements(db, p.id, 20);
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
			tab: tab as 'overview' | 'stock' | 'history',
			photoError: url.searchParams.get('photoError') === '1',
			contents,
			firstContentItemId: contentLines[0]?.itemId ?? null,
			held: (await heldByProduct(db)).get(p.id) ?? 0,
			fresh: st.fresh,
			frozen: st.frozen,
			priceText: money(p.priceCents),
			colorName: PRODUCT_COLORS.find((c) => c.hex === p.color)?.label ?? null,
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
	});

type StockAction = 'freeze' | 'thaw' | 'addStock' | 'voidMove' | 'counted';

/** Runs a stock write and reports success, or the field errors for the form that sent it. */
function stockAction(
	stock: StockAction,
	run: (data: FormData, id: string, userId: string | null) => unknown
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
		const form = await request.formData();
		return runExclusive(async () => {
			if (!(await getProduct(getDb(), params.id))) error(404, 'Product not found');
			try {
				await run(form, params.id, locals.user?.id ?? null);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { stock, fields: e.fields });
				throw e;
			}
			return { stock, saved: true };
		});
	};
}

const text = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

export const actions: Actions = {
	forSale: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			if (!(await getProduct(db, params.id))) error(404, 'Product not found');
			await setProductForSale(db, params.id, data.get('forSale') === 'on');
			return { forSaleSaved: true };
		});
	},
	freeze: stockAction(
		'freeze',
		async (data, productId, userId) =>
			await freeze(getDb(), {
				productId,
				qty: wholeNumber(text(data, 'qty')),
				occurredAt: Date.now(),
				userId
			})
	),
	thaw: stockAction(
		'thaw',
		async (data, productId, userId) =>
			await thaw(getDb(), {
				productId,
				qty: wholeNumber(text(data, 'qty')),
				occurredAt: Date.now(),
				userId
			})
	),
	addStock: stockAction('addStock', async (data, productId, userId) => {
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
			occurredAt = parseOccurredAt(
				text(data, 'date'),
				(await getSettings(getDb()))?.timezone ?? 'UTC'
			);
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		if (Object.keys(errors).length) throw new ValidationError(errors);
		await addStockByHand(getDb(), {
			productId,
			qty,
			unitCostCents,
			frozen: data.get('frozen') === 'on',
			occurredAt,
			userId
		});
	}),
	voidMove: stockAction('voidMove', async (data, productId) => {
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
				await voidWriteOff(db, row.writeOffId, text(data, 'reason'), Date.now());
			} catch (e) {
				if (e instanceof ValidationError && e.fields.writeOff)
					throw new ValidationError({ movement: e.fields.writeOff });
				throw e;
			}
			return;
		}
		await voidProductMovement(db, id, text(data, 'reason'), Date.now(), { productId });
	}),
	/** A count: stock becomes what was counted, at no cost, and Needs a count clears. */
	counted: stockAction(
		'counted',
		async (data, productId, userId) =>
			await recordCount(getDb(), {
				productId,
				fresh: wholeNumber(text(data, 'fresh')),
				frozen: wholeNumber(text(data, 'frozen')),
				occurredAt: Date.now(),
				userId
			})
	)
};
