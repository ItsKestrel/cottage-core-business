import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { products } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import { setFlashCookie } from '../../../../lib/server/auth/cookies';
import { packOptions, packPreview, recordPack } from '../../../../lib/server/products/packing';
import { PACK_FLASH_COOKIE } from '../../../../lib/server/products/pack-view';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import { shownUnit, timeZoneOf } from '../../../../lib/server/kitchen/make-view';
import { parseAmount } from '../../../../lib/amount';
import { todayYmd } from '../../../../lib/dates';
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

// No money, ever: every field is built here, never spread from the preview or the product.
export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const product = requireProduct(db, params.productId);
	const preview = packPreview(db, product.id, 1);
	return {
		product: { id: product.id, name: product.name },
		/** The latest day a pack can be dated, in the business time zone. */
		today: todayYmd(timeZoneOf(db)),
		upTo: packOptions(db).products.find((p) => p.productId === product.id)?.upTo ?? 0,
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
