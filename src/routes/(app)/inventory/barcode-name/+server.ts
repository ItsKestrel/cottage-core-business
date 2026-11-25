import { json } from '@sveltejs/kit';
import { normalizeBarcode } from '../../../../lib/barcodes';
import { getDb } from '../../../../lib/server/db';
import { lookupBarcodeName } from '../../../../lib/server/inventory/openfoodfacts';
import { getSettings } from '../../../../lib/server/settings';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	if (!getSettings(getDb())?.barcodeLookup) return json({ name: null });
	const code = normalizeBarcode(event.url.searchParams.get('code') ?? '');
	if (!code) return json({ name: null });
	return json({ name: await lookupBarcodeName(code, { fetch: event.fetch }) });
};
