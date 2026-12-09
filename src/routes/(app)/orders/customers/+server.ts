import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { searchCustomers } from '../../../../lib/core/orders/customers';
import { getSettings } from '../../../../lib/core/settings';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

/** Past customers for the New order name field. Owner only, as part of (app). */
export const GET: RequestHandler = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const timeZone = (await getSettings(db))?.timezone ?? 'UTC';
		const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' });
		const q = (url.searchParams.get('q') ?? '').slice(0, 60);
		return json(
			{
				customers: (await searchCustomers(db, q)).map((c) => ({
					name: c.name,
					phone: c.phone ?? '',
					email: c.email ?? '',
					notes: c.notes ?? '',
					lastOrderText: c.lastOrderAt ? `last order ${day.format(new Date(c.lastOrderAt))}` : ''
				}))
			},
			{ headers: { 'Cache-Control': 'no-store' } }
		);
	});
