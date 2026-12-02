import { error, fail, redirect, type ActionFailure, type Cookies } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items, productLines, products } from '../db/schema';
import { ValidationError } from '../errors';
import { setFlashCookie } from '../auth/cookies';
import { packOptions, packPreview, recordPack } from './packing';
import { ORDER_FLASH_COOKIE, PACK_FLASH_COOKIE, readyRow, type ReadyRow } from './pack-view';
import { parseOccurredAt } from '../inventory/form';
import { shownUnit, timeZoneOf } from '../kitchen/make-view';
import { parseAmount } from '../../amount';
import { todayYmd } from '../../dates';
import { getOrder, orderTitle } from '../orders/orders';
import { addSetAside } from '../orders/set-aside';
import { typedBase } from '../../lot-amount';
import { safeBack } from '../../back-link';
import { backLabel } from '../back-label';

// Everything the Package screen needs on the server, shared by /package and the old
// /package/[productId] route. No money anywhere: every field is built here, never spread.

const round9 = (n: number) => Math.round(n * 1e9) / 1e9;

export function requireProduct(db: AppDb, id: string) {
	const p = db
		.select({ id: products.id, name: products.name })
		.from(products)
		.where(eq(products.id, id))
		.get();
	if (!p) error(404, 'Product not found');
	return p;
}

/** A product's content items (not packaging), in line order, each once. */
export function contentItemIds(db: AppDb, productId: string): string[] {
	const rows = db
		.select({ itemId: productLines.itemId })
		.from(productLines)
		.where(and(eq(productLines.productId, productId), eq(productLines.kind, 'content')))
		.orderBy(productLines.position)
		.all();
	return [...new Set(rows.map((r) => r.itemId))];
}

/** One pack's contents, each in the unit it's typed in. */
export function packContents(db: AppDb, productId: string) {
	return packPreview(db, productId, 1).takes.map((t) => ({
		itemId: t.itemId,
		itemName: t.itemName,
		/** Null when the product's amount can't be worked out: it's typed in when packing. */
		perPackBase: t.known ? t.qtyBase : null,
		beforeBase: t.beforeBase,
		unitLabel: t.unitLabel,
		shown: shownUnit(db, t.itemId, t.unitLabel)
	}));
}

/** The order line this pack is for, when `orderId`/`lineId` name a line of this product on an order. */
export function packLineFor(
	db: AppDb,
	productId: string,
	orderId: string | null,
	lineId: string | null
) {
	if (!orderId || !lineId) return null;
	const o = getOrder(db, orderId, todayYmd(timeZoneOf(db)));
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
		takes: ReturnType<typeof packContents>;
		packaging: { itemName: string; qty: number; unitLabel: string }[];
		forOrder: { orderId: string; lineId: string; title: string; packsDefault: number } | null;
	} | null;
};

const NONE_ON_HAND = 'none on hand';

/** The Package screen's data for the good and product named in the url (each may be null). */
export function packageView(
	db: AppDb,
	opts: {
		item: string | null;
		product: string | null;
		order: string | null;
		line: string | null;
		packs: number | null;
		back: string | null;
	}
): PackageView {
	const timeZone = timeZoneOf(db);
	const backPath = safeBack(opts.back);
	const back = backPath ? { href: backPath, label: backLabel(db, backPath) } : null;
	const opt = packOptions(db);
	// Non-archived products with contents are exactly opt.products; what each one packs:
	const contentOf = new Map(
		opt.products.map((p) => [p.productId, contentItemIds(db, p.productId)])
	);

	// A named product that's known, not archived and packs something.
	const named = opts.product ? opt.products.find((p) => p.productId === opts.product) : undefined;
	const namedItems = named ? (contentOf.get(named.productId) ?? []) : [];

	const goods: PackageView['goods'] = opt.ready.map((r) => {
		const row: ReadyRow = readyRow(db, r, timeZone);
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
		const item = db.select({ name: items.name }).from(items).where(eq(items.id, itemId)).get();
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

	const preview = packPreview(db, productRow.productId, 1);
	const target = packLineFor(db, productRow.productId, opts.order, opts.line);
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
			takes: packContents(db, productRow.productId),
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

/**
 * The whole pack action: reads the form, records the pack, and always redirects on success
 * (to the order for an order line, else back to the same good and product on /package).
 */
export async function runPack(
	db: AppDb,
	args: {
		productId: string;
		fd: FormData;
		userId: string | null;
		url: URL;
		cookies: Cookies;
	}
): Promise<ActionFailure<{ message: string; field: string }>> {
	const { fd, url, cookies } = args;
	const product = requireProduct(db, args.productId);
	const packs = parseAmount(String(fd.get('packs') ?? '')) ?? NaN;

	// Each amount is typed in its shown unit (kg for a dough shown in kg); packing takes base.
	// The scaled amount, or all on hand, typed back as shown (rounded) is exactly that.
	const contents = packContents(db, product.id);
	const takes: Record<string, number> = {};
	for (const t of contents) {
		const field = `take.${t.itemId}`;
		const text = String(fd.get(field) ?? '').trim();
		if (text === '') continue;
		const scaled =
			t.perPackBase !== null && Number.isInteger(packs) ? [round9(t.perPackBase * packs)] : [];
		const base = typedBase(text, t.shown, [...scaled, t.beforeBase]);
		if (base === null) return fail(400, { message: `Enter how much ${t.itemName} to take`, field });
		takes[t.itemId] = base;
	}

	let result;
	try {
		// A backdated day is stored at noon; blank or today is now.
		const occurredAt = parseOccurredAt(String(fd.get('date') ?? '').trim(), timeZoneOf(db));
		result = recordPack(db, {
			productId: product.id,
			packs,
			takes,
			location: String(fd.get('location') ?? '') as 'fresh' | 'frozen',
			occurredAt,
			userId: args.userId
		});
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		const [key, message] = Object.entries(e.fields)[0] ?? ['', e.message];
		return fail(400, { message, field: key.replace(/^takes\./, 'take.') });
	}
	const target = packLineFor(
		db,
		product.id,
		String(fd.get('order') ?? '') || null,
		String(fd.get('line') ?? '') || null
	);
	if (target) {
		const { added } = addSetAside(db, target.order.id, target.line.id, packs, Date.now());
		setFlashCookie(
			cookies,
			url,
			ORDER_FLASH_COOKIE,
			JSON.stringify({
				message:
					added > 0
						? `Packed ${packs} · ${added} set aside for #${target.order.number}`
						: `Packed ${packs} · the order can't take more`,
				warnings: result.warnings
			}),
			'/orders'
		);
		const keep = safeBack(String(fd.get('back') ?? '') || null);
		redirect(
			303,
			`/orders/${target.order.id}${keep ? `?${new URLSearchParams({ back: keep })}` : ''}`
		);
	}
	setFlashCookie(
		cookies,
		url,
		PACK_FLASH_COOKIE,
		JSON.stringify({ message: `Packed ${packs} ${product.name}`, warnings: result.warnings }),
		'/package'
	);
	const back = new URLSearchParams();
	const item = String(fd.get('item') ?? '') || contents[0]?.itemId;
	if (item) back.set('item', item);
	back.set('product', product.id);
	const keep = safeBack(String(fd.get('back') ?? '') || null);
	if (keep) back.set('back', keep);
	redirect(303, `/package?${back}`);
}
