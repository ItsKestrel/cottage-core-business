import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { getExpense } from '../../../../../lib/server/expenses/expenses';
import { readReceipt, receiptsDir } from '../../../../../lib/server/expenses/receipts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const e = getExpense(getDb(), params.id);
	if (!e?.receiptFile || !e.receiptMime) error(404, 'No receipt');
	const bytes = readReceipt(receiptsDir(), e.receiptFile);
	if (!bytes) error(404, 'No receipt');
	return new Response(bytes as BodyInit, {
		headers: {
			'Content-Type': e.receiptMime,
			'Cache-Control': 'private, max-age=3600',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
