import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { barcodeAnswer } from '../../../../lib/core/inventory/barcodes';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const GET: RequestHandler = (event) =>
	runExclusive(async () =>
		json(
			await barcodeAnswer(getDb(), event.url.searchParams.get('code') ?? '', event.fetch, {
				// The list only routes; Add item looks the name up itself.
				lookup: event.url.searchParams.get('lookup') !== '0'
			})
		)
	);
