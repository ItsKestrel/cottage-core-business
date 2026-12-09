import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { getExpense } from '../../../../../lib/core/expenses/expenses';
import { readReceipt } from '../../../../../lib/core/expenses/receipts';
import type { RequestHandler } from './$types';
import { serverFiles } from '../../../../../lib/server/files';
import { runExclusive } from '../../../../../lib/core/db/lock';

export const GET: RequestHandler = ({ params }) =>
	runExclusive(async () => {
		const e = await getExpense(getDb(), params.id);
		if (!e?.receiptFile || !e.receiptMime) error(404, 'No receipt');
		const bytes = await readReceipt(serverFiles(), e.receiptFile);
		if (!bytes) error(404, 'No receipt');
		return new Response(bytes as BodyInit, {
			headers: {
				'Content-Type': e.receiptMime,
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff'
			}
		});
	});
