import { packageView } from '../../../lib/core/products/pack-action';
import { runPack } from '../../../lib/backend/products/pack-action';
import { parsePackFlash } from '../../../lib/backend/products/pack-flash';
import { PACK_FLASH_COOKIE } from '../../../lib/core/products/pack-view';
import type { BackendActions, BackendEvent } from '../../../lib/backend/types';

// What's ready to package, which products it packs into, and the pack form for the one picked.
// No money, ever: every field is built in packageView.
export const load = async ({ db, url, flash }: BackendEvent) => {
	const q = url.searchParams;
	return {
		...(await packageView(db, {
			item: q.get('item'),
			product: q.get('product'),
			order: q.get('order'),
			line: q.get('line'),
			packs: Number(q.get('packs') ?? '') || null,
			back: q.get('back')
		})),
		packed: parsePackFlash(flash.take(PACK_FLASH_COOKIE))
	};
};

export const actions = {
	pack: (e) => runPack(e, { productId: String(e.formData.get('product') ?? ''), fd: e.formData })
} satisfies BackendActions;
