import { error, fail, redirect, type ActionFailure, type Cookies } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { products } from '../../core/db/schema';
import { ValidationError } from '../../core/errors';
import { setFlashCookie } from '../auth/cookies';
import { packContents, packLineFor } from '../../core/products/pack-action';
import { recordPack } from '../../core/products/packing';
import { ORDER_FLASH_COOKIE, PACK_FLASH_COOKIE } from '../../core/products/pack-view';
import { parseOccurredAt } from '../../core/inventory/form';
import { timeZoneOf } from '../../core/kitchen/make-view';
import { parseAmount } from '../../amount';
import { addSetAside } from '../../core/orders/set-aside';
import { typedBase } from '../../lot-amount';
import { safeBack } from '../../back-link';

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
	const contents = await packContents(db, product.id);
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
		const occurredAt = parseOccurredAt(String(fd.get('date') ?? '').trim(), await timeZoneOf(db));
		result = await recordPack(db, {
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
	const target = await packLineFor(
		db,
		product.id,
		String(fd.get('order') ?? '') || null,
		String(fd.get('line') ?? '') || null
	);
	if (target) {
		const { added } = await addSetAside(db, target.order.id, target.line.id, packs, Date.now());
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
