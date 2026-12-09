import { and, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, productLines } from '../db/schema';
import { packOptions, packPreview } from './packing';
import { readyRow, type ReadyRow } from './pack-view';
import { shownUnit, timeZoneOf } from '../kitchen/make-view';
import { todayYmd } from '../../dates';
import { getOrder, orderTitle } from '../orders/orders';
import { safeBack } from '../../back-link';
import { backLabel } from '../back-label';
import { mapSeq } from '../async';

// Everything the Package screen needs on the server, shared by /package and the old
// /package/[productId] route. No money anywhere: every field is built here, never spread.

/** A product's content items (not packaging), in line order, each once. */
export async function contentItemIds(db: CoreDb, productId: string): Promise<string[]> {
	const rows = await db
		.select({ itemId: productLines.itemId })
		.from(productLines)
		.where(and(eq(productLines.productId, productId), eq(productLines.kind, 'content')))
		.orderBy(productLines.position)
		.all();
	return [...new Set(rows.map((r) => r.itemId))];
}

/** One pack's contents, each in the unit it's typed in. */
export async function packContents(db: CoreDb, productId: string) {
	return await mapSeq((await packPreview(db, productId, 1)).takes, async (t) => ({
		itemId: t.itemId,
		itemName: t.itemName,
		/** Null when the product's amount can't be worked out: it's typed in when packing. */
		perPackBase: t.known ? t.qtyBase : null,
		beforeBase: t.beforeBase,
		unitLabel: t.unitLabel,
		shown: await shownUnit(db, t.itemId, t.unitLabel)
	}));
}

/** The order line this pack is for, when `orderId`/`lineId` name a line of this product on an order. */
export async function packLineFor(
	db: CoreDb,
	productId: string,
	orderId: string | null,
	lineId: string | null
) {
	if (!orderId || !lineId) return null;
	const o = await getOrder(db, orderId, todayYmd(await timeZoneOf(db)));
	const l = o?.lines.find((x) => x.id === lineId && x.productId === productId);
	return o && l ? { order: o, line: l } : null;
}

export type PackageView = {
	goods: {
		itemId: string;
		name: string;
		amountText: string;
		detailText: string;
		productCount: number;
		onHand: boolean;
	}[];
	picked: {
		itemId: string;
		name: string;
		amountText: string;
		products: { productId: string; name: string; upTo: number }[];
	} | null;
	product: { id: string; name: string } | null;
	/** Where the Back link goes (a safe same-site path) and what it reads. */
	back: { href: string; label: string } | null;
	form: {
		upTo: number;
		/** The order line's default, else the `packs` param when a positive integer, else null. */
		packsDefault: number | null;
		today: string;
		takes: Awaited<ReturnType<typeof packContents>>;
		packaging: { itemName: string; qty: number; unitLabel: string }[];
		forOrder: { orderId: string; lineId: string; title: string; packsDefault: number } | null;
	} | null;
};

const NONE_ON_HAND = 'none on hand';

/** The Package screen's data for the good and product named in the url (each may be null). */
export async function packageView(
	db: CoreDb,
	opts: {
		item: string | null;
		product: string | null;
		order: string | null;
		line: string | null;
		packs: number | null;
		back: string | null;
	}
): Promise<PackageView> {
	const timeZone = await timeZoneOf(db);
	const backPath = safeBack(opts.back);
	const back = backPath ? { href: backPath, label: await backLabel(db, backPath) } : null;
	const opt = await packOptions(db);
	// Non-archived products with contents are exactly opt.products; what each one packs:
	const contentOf = new Map(
		await mapSeq(opt.products, async (p) => [p.productId, await contentItemIds(db, p.productId)])
	);

	// A named product that's known, not archived and packs something.
	const named = opts.product ? opt.products.find((p) => p.productId === opts.product) : undefined;
	const namedItems = named ? (contentOf.get(named.productId) ?? []) : [];

	const goods: PackageView['goods'] = await mapSeq(opt.ready, async (r) => {
		const row: ReadyRow = await readyRow(db, r, timeZone);
		return {
			itemId: row.itemId,
			name: row.itemName,
			amountText: row.amountText,
			detailText: row.detailText,
			productCount: 0,
			onHand: true
		};
	});
	for (const itemId of namedItems) {
		if (goods.some((g) => g.itemId === itemId)) continue;
		const item = await db
			.select({ name: items.name })
			.from(items)
			.where(eq(items.id, itemId))
			.get();
		if (!item) continue;
		goods.push({
			itemId,
			name: item.name,
			amountText: NONE_ON_HAND,
			detailText: '',
			productCount: 0,
			onHand: false
		});
	}
	goods.sort((a, b) => a.name.localeCompare(b.name, 'en'));
	for (const g of goods)
		g.productCount = opt.products.filter((p) =>
			contentOf.get(p.productId)?.includes(g.itemId)
		).length;

	let pickedGood: PackageView['goods'][number] | undefined;
	if (named && namedItems.length) {
		const id = opts.item && namedItems.includes(opts.item) ? opts.item : namedItems[0];
		pickedGood = goods.find((g) => g.itemId === id);
	}
	pickedGood ??= goods.find((g) => g.itemId === opts.item);
	pickedGood ??= goods.find((g) => g.productCount > 0) ?? goods[0];
	if (!pickedGood) return { goods, picked: null, product: null, back, form: null };

	const using = opt.products.filter((p) => contentOf.get(p.productId)?.includes(pickedGood.itemId));
	const picked = {
		itemId: pickedGood.itemId,
		name: pickedGood.name,
		amountText: pickedGood.amountText,
		products: using.map((p) => ({ productId: p.productId, name: p.name, upTo: p.upTo }))
	};
	const productRow = named && namedItems.includes(pickedGood.itemId) ? named : (using[0] ?? null);
	if (!productRow) return { goods, picked, product: null, back, form: null };

	const preview = await packPreview(db, productRow.productId, 1);
	const target = await packLineFor(db, productRow.productId, opts.order, opts.line);
	return {
		goods,
		picked,
		product: { id: productRow.productId, name: productRow.name },
		back,
		form: {
			upTo: productRow.upTo,
			packsDefault: target
				? Math.max(1, Math.min(target.line.qty - target.line.setAsideQty, productRow.upTo))
				: opts.packs !== null && Number.isInteger(opts.packs) && opts.packs > 0
					? opts.packs
					: null,
			today: todayYmd(timeZone),
			takes: await packContents(db, productRow.productId),
			packaging: preview.packaging.map((p) => ({
				itemName: p.itemName,
				qty: p.qty,
				unitLabel: p.unitLabel
			})),
			/** The order line being packed for, and how many packs it still takes. */
			forOrder: target
				? {
						orderId: target.order.id,
						lineId: target.line.id,
						title: orderTitle(target.order),
						packsDefault: Math.max(
							1,
							Math.min(target.line.qty - target.line.setAsideQty, productRow.upTo)
						)
					}
				: null
		}
	};
}
