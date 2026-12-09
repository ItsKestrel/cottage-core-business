import { inArray } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events } from '../db/schema';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { orderTaxShareMap, paymentsIn, salesIn } from './rows';

export type TaxSummary = {
	taxOn: boolean;
	taxCents: number;
	salesBeforeTaxCents: number;
	bySource: {
		label: string;
		eventId: string | null;
		taxCents: number;
		salesBeforeTaxCents: number;
	}[];
};

/** Cash-basis sales tax: sale tax on the sale date, order tax as each payment's share on its paid date. */
export async function taxSummary(db: CoreDb, r: Range): Promise<TaxSummary> {
	const sales = await salesIn(db, r);
	const payments = await paymentsIn(db, r);
	const shares = await orderTaxShareMap(db, [...new Set(payments.map((p) => p.orderId))]);

	const perEvent = new Map<string, { tax: number; net: number }>();
	const other = { tax: 0, net: 0 };
	for (const s of sales) {
		const bucket = s.eventId
			? (perEvent.get(s.eventId) ?? perEvent.set(s.eventId, { tax: 0, net: 0 }).get(s.eventId)!)
			: other;
		bucket.tax += s.taxCents;
		bucket.net += s.totalCents - s.taxCents;
	}
	const orderBucket = { tax: 0, net: 0 };
	for (const p of payments) {
		const share = shares.get(p.id) ?? 0;
		orderBucket.tax += share;
		orderBucket.net += p.amountCents - share;
	}

	const names = new Map(
		perEvent.size
			? (
					await db
						.select({ id: events.id, name: events.name })
						.from(events)
						.where(inArray(events.id, [...perEvent.keys()]))
						.all()
				).map((e) => [e.id, e.name])
			: []
	);
	const bySource: TaxSummary['bySource'] = [...perEvent]
		.map(([eventId, b]) => ({
			label: names.get(eventId) ?? 'Event',
			eventId: eventId as string | null,
			taxCents: b.tax,
			salesBeforeTaxCents: b.net
		}))
		.sort((a, b) => a.label.localeCompare(b.label, 'en'));
	if (payments.length)
		bySource.push({
			label: 'Orders',
			eventId: null,
			taxCents: orderBucket.tax,
			salesBeforeTaxCents: orderBucket.net
		});
	if (other.net !== 0 || other.tax !== 0)
		bySource.push({
			label: 'Other sales',
			eventId: null,
			taxCents: other.tax,
			salesBeforeTaxCents: other.net
		});

	return {
		taxOn: ((await getSettings(db))?.taxMode ?? 'off') !== 'off',
		taxCents: bySource.reduce((sum, s) => sum + s.taxCents, 0),
		salesBeforeTaxCents: bySource.reduce((sum, s) => sum + s.salesBeforeTaxCents, 0),
		bySource
	};
}
