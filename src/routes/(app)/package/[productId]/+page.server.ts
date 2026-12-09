import { redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { contentItemIds } from '../../../../lib/core/products/pack-action';
import { requireProduct, runPack } from '../../../../lib/server/products/pack-action';
import type { Actions, PageServerLoad } from './$types';

// The old per-product Package page: now a link into /package, keeping the order it was for.
// There is intentionally no +page.svelte here: the load always redirects or 404s, and the thin
// pack action below only serves pages that were opened before the update.
export const load: PageServerLoad = async ({ params, url }) => {
	const db = getDb();
	const product = requireProduct(db, params.productId);
	const to = new URLSearchParams();
	const item = (await contentItemIds(db, product.id))[0];
	if (item) to.set('item', item);
	to.set('product', product.id);
	const order = url.searchParams.get('order');
	const line = url.searchParams.get('line');
	if (order) to.set('order', order);
	if (line) to.set('line', line);
	redirect(303, `/package?${to}`);
};

// Kept so a pack page opened before the update still posts successfully.
export const actions: Actions = {
	pack: async ({ params, url, request, locals, cookies }) =>
		runPack(getDb(), {
			productId: params.productId,
			fd: await request.formData(),
			userId: locals.user?.id ?? null,
			url,
			cookies
		})
};
