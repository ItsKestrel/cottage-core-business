import { getDb } from '../../../lib/server/db';
import { listOrders, orderTitle } from '../../../lib/core/orders/orders';
import { creatorName, creatorNames } from '../../../lib/core/users';
import { getSettings } from '../../../lib/core/settings';
import { todayYmd } from '../../../lib/dates';
import { formatMoney } from '../../../lib/money';
import { STATUS_TEXT, balanceText, dueText } from '../../../lib/order-text';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const today = todayYmd(s?.timezone ?? 'UTC');
		const show = url.searchParams.get('show') === 'all' ? 'all' : 'open';
		const money = (c: number) => formatMoney(c, s?.currency ?? 'USD', 'en-US');
		const { names, many } = await creatorNames(db);
		return {
			show,
			showBy: many,
			orders: (await listOrders(db, { status: show, today })).map((o) => ({
				id: o.id,
				title: orderTitle(o),
				dueText: dueText(o),
				status: o.status,
				statusText: STATUS_TEXT[o.status],
				balanceText: o.status === 'cancelled' ? null : balanceText(o.balanceCents, money),
				overdue: o.overdue,
				byName: creatorName(names, o.createdBy)
			}))
		};
	});
