import type { load as L } from './page.backend';
import { backendLoad } from '../../../../lib/backend/client';
import { transport } from '../../../../lib/impl/transport';
import type { PageLoad } from './$types';

export const load: PageLoad = async (e) => {
	const data = await backendLoad<typeof L>(e, 'page:/(app)/inventory/new');
	const { scan } = data;
	if (!scan?.code) return { categories: data.categories, scan: null };
	// The name lookup goes over the network, so the barcode endpoint does it, outside the database lock.
	let name: string | null = null;
	if (scan.lookUp) {
		try {
			const res = await transport.request(
				`/inventory/barcode?code=${encodeURIComponent(scan.code)}`,
				undefined,
				e.fetch
			);
			if (res.ok) name = ((await res.json()) as { name?: string | null }).name ?? null;
		} catch {
			// No name: the page asks for one by hand.
		}
	}
	return { categories: data.categories, scan: { code: scan.code, known: scan.known, name } };
};
