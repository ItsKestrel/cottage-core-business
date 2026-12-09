import type { CoreDb } from '../db/types';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { paymentsIn, pickedUpOrdersIn, refundsAfterPickup, salesIn, ymdOf } from './rows';

export type ChannelFigures = {
	salesCents: number;
	count: number;
	cogsCents: number;
	grossProfitCents: number;
};

const empty = (): ChannelFigures => ({
	salesCents: 0,
	count: 0,
	cogsCents: 0,
	grossProfitCents: 0
});

/**
 * Sales split into booth (everything rung up on the selling screen) and orders (picked up, less
 * refunds after pickup), before tax, on the same rules as salesSummary so the totals agree.
 */
export async function channelSummary(
	db: CoreDb,
	r: Range
): Promise<{
	booth: ChannelFigures;
	orders: ChannelFigures;
	total: ChannelFigures;
	byDay: Map<string, { boothCents: number; ordersCents: number }>;
	costsMissing: boolean;
}> {
	const tz = (await getSettings(db))?.timezone ?? 'UTC';
	const booth = empty();
	const orders = empty();
	let costsMissing = false;
	// Summed in salesSummary's order so the fractional-cent costs agree exactly.
	let cogsCents = 0;
	const byDay = new Map<string, { boothCents: number; ordersCents: number }>();
	const day = (ymd: string) => {
		let d = byDay.get(ymd);
		if (!d) byDay.set(ymd, (d = { boothCents: 0, ordersCents: 0 }));
		return d;
	};
	for (const sale of await salesIn(db, r)) {
		const net = sale.totalCents - sale.taxCents;
		booth.salesCents += net;
		booth.count += 1;
		booth.cogsCents += sale.costCents;
		cogsCents += sale.costCents;
		if (sale.costIncomplete) costsMissing = true;
		day(ymdOf(sale.occurredAt, tz)).boothCents += net;
	}
	for (const o of await pickedUpOrdersIn(db, r)) {
		const net = o.totalCents - o.taxCents;
		orders.salesCents += net;
		orders.count += 1;
		orders.cogsCents += o.costCents;
		cogsCents += o.costCents;
		if (o.costIncomplete) costsMissing = true;
		day(ymdOf(o.pickedUpAt!, tz)).ordersCents += net;
	}
	for (const f of await refundsAfterPickup(db, await paymentsIn(db, r))) {
		orders.salesCents += f.cents;
		day(f.paidOn).ordersCents += f.cents;
	}
	booth.grossProfitCents = booth.salesCents - booth.cogsCents;
	orders.grossProfitCents = orders.salesCents - orders.cogsCents;
	const salesCents = booth.salesCents + orders.salesCents;
	const total: ChannelFigures = {
		salesCents,
		count: booth.count + orders.count,
		cogsCents,
		grossProfitCents: salesCents - cogsCents
	};
	return { booth, orders, total, byDay, costsMissing };
}
