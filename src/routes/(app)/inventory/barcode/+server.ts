import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { barcodeScan, scanAnswer } from '../../../../lib/core/inventory/barcodes';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const GET: RequestHandler = async (event) => {
	const scan = await runExclusive(() =>
		barcodeScan(getDb(), event.url.searchParams.get('code') ?? '', {
			// The list only routes; Add item looks the name up itself.
			lookup: event.url.searchParams.get('lookup') !== '0'
		})
	);
	// The name lookup goes over the network: outside the lock, so other requests don't wait on it.
	return json(await scanAnswer(scan, event.fetch));
};
