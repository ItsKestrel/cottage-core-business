import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { products } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import { setFlashCookie } from '../../../../lib/server/auth/cookies';
import { packOptions, packPreview, recordPack } from '../../../../lib/server/products/packing';
import { ORDER_FLASH_COOKIE, PACK_FLASH_COOKIE } from '../../../../lib/server/products/pack-view';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import { shownUnit, timeZoneOf } from '../../../../lib/server/kitchen/make-view';
import { parseAmount } from '../../../../lib/amount';
import { todayYmd } from '../../../../lib/dates';
import { getOrder, orderTitle } from '../../../../lib/server/orders/orders';
import { addSetAside } from '../../../../lib/server/orders/set-aside';
import { typedBase } from '../../../../lib/lot-amount';
import type { Actions, PageServerLoad } from './$types';

function requireProduct(db: AppDb, id: string) {
	const p = db
		.select({ id: products.id, name: products.name })
		.from(products)
		.where(eq(products.id, id))
		.get();
	if (!p) error(404, 'Product not found');
	return p;
}

/** One pack's contents, each in the unit it's typed in. */
function contentsOf(db: AppDb, productId: string) {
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
function lineFor(db: AppDb, productId: string, orderId: string | null, lineId: string | null) {
	if (!orderId || !lineId) return null;
	const o = getOrder(db, orderId, todayYmd(timeZoneOf(db)));
	const l = o?.lines.find((x) => x.id === lineId && x.productId === productId);
	return o && l ? { order: o, line: l } : null;
}

// No money, ever: every field is built here, never spread from the preview or the product.
export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const product = requireProduct(db, params.productId);
	const preview = packPreview(db, product.id, 1);
	const upTo = packOptions(db).products.find((p) => p.productId === product.id)?.upTo ?? 0;
	const target = lineFor(
		db,
		product.id,
		url.searchParams.get('order'),
		url.searchParams.get('line')
	);
	return {
		product: { id: product.id, name: product.name },
		/** The order line being packed for, and how many packs it still takes. */
		forOrder: target
			? {
					orderId: target.order.id,
					lineId: target.line.id,
					title: orderTitle(target.order),
					packsDefault: Math.max(1, Math.min(target.line.qty - target.line.setAsideQty, upTo))
				}
			: null,
		/** The latest day a pack can be dated, in the business time zone. */
		today: todayYmd(timeZoneOf(db)),
		upTo,
		takes: contentsOf(db, product.id),
		packaging: preview.packaging.map((p) => ({
			itemName: p.itemName,
			qty: p.qty,
			unitLabel: p.unitLabel
		}))
	};
};

const round9 = (n: number) => Math.round(n * 1e9) / 1e9;

export const actions: Actions = {
	pack: async ({ params, url, request, locals, cookies }) => {
		const db = getDb();
		const product = requireProduct(db, params.productId);
		const fd = await request.formData();
		const packs = parseAmount(String(fd.get('packs') ?? '')) ?? NaN;

		// Each amount is typed in its shown unit (kg for a dough shown in kg); packing takes base.
		// The scaled amount, or all on hand, typed back as shown (rounded) is exactly that.
		const takes: Record<string, number> = {};
		for (const t of contentsOf(db, product.id)) {
			const field = `take.${t.itemId}`;
			const text = String(fd.get(field) ?? '').trim();
			if (text === '') continue;
			const scaled =
				t.perPackBase !== null && Number.isInteger(packs) ? [round9(t.perPackBase * packs)] : [];
			const base = typedBase(text, t.shown, [...scaled, t.beforeBase]);
			if (base === null)
				return fail(400, { message: `Enter how much ${t.itemName} to take`, field });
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
				userId: locals.user?.id ?? null
			});
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			const [key, message] = Object.entries(e.fields)[0] ?? ['', e.message];
			return fail(400, { message, field: key.replace(/^takes\./, 'take.') });
		}
		const target = lineFor(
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
			redirect(303, `/orders/${target.order.id}`);
		}
		setFlashCookie(
			cookies,
			url,
			PACK_FLASH_COOKIE,
			JSON.stringify({ message: `Packed ${packs} ${product.name}`, warnings: result.warnings }),
			'/package'
		);
		redirect(303, '/package');
	}
};
