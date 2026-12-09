import { getDb } from '../../../lib/server/db';
import { packageView } from '../../../lib/core/products/pack-action';
import { runPack } from '../../../lib/server/products/pack-action';
import { takePackFlash } from '../../../lib/server/products/pack-flash';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

// What's ready to package, which products it packs into, and the pack form for the one picked.
// No money, ever: every field is built in packageView.
export const load: PageServerLoad = ({ url, cookies }) =>
	runExclusive(async () => {
		const q = url.searchParams;
		return {
			...(await packageView(getDb(), {
				item: q.get('item'),
				product: q.get('product'),
				order: q.get('order'),
				line: q.get('line'),
				packs: Number(q.get('packs') ?? '') || null,
				back: q.get('back')
			})),
			packed: takePackFlash(cookies)
		};
	});

export const actions: Actions = {
	pack: async ({ url, request, locals, cookies }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			return runPack(getDb(), {
				productId: String(fd.get('product') ?? ''),
				fd,
				userId: locals.user?.id ?? null,
				url,
				cookies
			});
		});
	}
};
