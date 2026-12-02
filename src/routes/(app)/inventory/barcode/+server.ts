import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { barcodeAnswer } from '../../../../lib/server/inventory/barcodes';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) =>
	json(await barcodeAnswer(getDb(), event.url.searchParams.get('code') ?? '', event.fetch));
