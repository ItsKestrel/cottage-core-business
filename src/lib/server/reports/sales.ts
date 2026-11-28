import { inArray } from 'drizzle-orm';
import type { AppDb } from '../db';
import { events, orders } from '../db/schema';
import type { OrderRow } from '../orders/orders';
import { getSettings } from '../settings';
import { marginPct } from '../../report-math';
import type { Range } from '../../report-period';
import { orderTaxShareMap, paymentsIn, pickedUpOrdersIn, salesIn, ymdOf } from './rows';

export type SalesSummary = {
	salesCents: number;
	eventsCents: number;
	ordersCents: number;
	otherCents: number;
	discountCents: number;
	cogsCents: number;
	grossProfitCents: number;
	marginPct: number | null;
	costsMissing: { saleIds: string[]; orderIds: string[] };
	/** Business date to that day's totals. */
	byDay: Map<string, { salesCents: number; cogsCents: number }>;
};

export type DayRow = {
	kind: 'event' | 'order' | 'other';
	id: string | null;
	label: string;
	href: string | null;
	salesCents: number;
	cogsCents: number;
	costsMissing: boolean;
};

/** Refunds on picked-up orders, dated by when they were paid; each is negative sales (tax removed). */
function refundsIn(db: AppDb, r: Range): { orderId: string; paidOn: string; cents: number }[] {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const refunds = paymentsIn(db, r).filter((p) => p.kind === 'refund');
	if (refunds.length === 0) return [];
	const ids = [...new Set(refunds.map((p) => p.orderId))];
	const orderById = new Map(
		db
			.select()
			.from(orders)
			.where(inArray(orders.id, ids))
			.all()
			.map((o) => [o.id, o])
	);
	const shares = orderTaxShareMap(db, ids);
	const out: { orderId: string; paidOn: string; cents: number }[] = [];
	for (const p of refunds) {
		const o = orderById.get(p.orderId);
		if (!o || o.status !== 'picked_up' || o.pickedUpAt === null) continue;
		if (p.paidOn < ymdOf(o.pickedUpAt, tz)) continue;
		out.push({ orderId: o.id, paidOn: p.paidOn, cents: p.amountCents - (shares.get(p.id) ?? 0) });
	}
	return out;
}

export function salesSummary(db: AppDb, r: Range): SalesSummary {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const byDay = new Map<string, { salesCents: number; cogsCents: number }>();
	const day = (ymd: string) => {
		let d = byDay.get(ymd);
		if (!d) byDay.set(ymd, (d = { salesCents: 0, cogsCents: 0 }));
		return d;
	};
	const s: SalesSummary = {
		salesCents: 0,
		eventsCents: 0,
		ordersCents: 0,
		otherCents: 0,
		discountCents: 0,
		cogsCents: 0,
		grossProfitCents: 0,
		marginPct: null,
		costsMissing: { saleIds: [], orderIds: [] },
		byDay
	};
	for (const sale of salesIn(db, r)) {
		const net = sale.totalCents - sale.taxCents;
		if (sale.eventId) s.eventsCents += net;
		else s.otherCents += net;
		s.discountCents += sale.discountCents;
		s.cogsCents += sale.costCents;
		if (sale.costIncomplete) s.costsMissing.saleIds.push(sale.id);
		const d = day(ymdOf(sale.occurredAt, tz));
		d.salesCents += net;
		d.cogsCents += sale.costCents;
	}
	for (const o of pickedUpOrdersIn(db, r)) {
		const net = o.totalCents - o.taxCents;
		s.ordersCents += net;
		s.discountCents += o.discountCents;
		s.cogsCents += o.costCents;
		if (o.costIncomplete) s.costsMissing.orderIds.push(o.id);
		const d = day(ymdOf(o.pickedUpAt!, tz));
		d.salesCents += net;
		d.cogsCents += o.costCents;
	}
	for (const f of refundsIn(db, r)) {
		s.ordersCents += f.cents;
		day(f.paidOn).salesCents += f.cents;
	}
	s.salesCents = s.eventsCents + s.ordersCents + s.otherCents;
	s.grossProfitCents = s.salesCents - s.cogsCents;
	s.marginPct = marginPct(s.salesCents, s.grossProfitCents);
	return s;
}

/**
 * One row per event with sales that day, per order picked up (or refunded after pickup) that day,
 * and an Other sales row when there are sales with no event. Events first, then orders, then Other.
 */
export function dayRows(db: AppDb, ymd: string): DayRow[] {
	const range = { from: ymd, to: ymd };
	const eventRows = new Map<string, DayRow>();
	let other: DayRow | null = null;
	for (const sale of salesIn(db, range)) {
		const net = sale.totalCents - sale.taxCents;
		let row: DayRow;
		if (sale.eventId) {
			let e = eventRows.get(sale.eventId);
			if (!e) {
				e = {
					kind: 'event',
					id: sale.eventId,
					label: '',
					href: `/events/${sale.eventId}`,
					salesCents: 0,
					cogsCents: 0,
					costsMissing: false
				};
				eventRows.set(sale.eventId, e);
			}
			row = e;
		} else {
			row = other ??= {
				kind: 'other',
				id: null,
				label: 'Other sales',
				href: null,
				salesCents: 0,
				cogsCents: 0,
				costsMissing: false
			};
		}
		row.salesCents += net;
		row.cogsCents += sale.costCents;
		if (sale.costIncomplete) row.costsMissing = true;
	}
	if (eventRows.size > 0) {
		const names = new Map(
			db
				.select({ id: events.id, name: events.name })
				.from(events)
				.where(inArray(events.id, [...eventRows.keys()]))
				.all()
				.map((e) => [e.id, e.name])
		);
		for (const [id, row] of eventRows) row.label = names.get(id) ?? 'Event';
	}
	const orderRows = new Map<string, DayRow>();
	const orderRow = (o: OrderRow): DayRow => {
		let row = orderRows.get(o.id);
		if (!row) {
			row = {
				kind: 'order',
				id: o.id,
				label: `Order #${o.number} · ${o.customerName}`,
				href: `/orders/${o.id}`,
				salesCents: 0,
				cogsCents: 0,
				costsMissing: false
			};
			orderRows.set(o.id, row);
		}
		return row;
	};
	for (const o of pickedUpOrdersIn(db, range)) {
		const row = orderRow(o);
		row.salesCents += o.totalCents - o.taxCents;
		row.cogsCents += o.costCents;
		if (o.costIncomplete) row.costsMissing = true;
	}
	const refunds = refundsIn(db, range);
	if (refunds.length > 0) {
		const byId = new Map(
			db
				.select()
				.from(orders)
				.where(inArray(orders.id, [...new Set(refunds.map((f) => f.orderId))]))
				.all()
				.map((o) => [o.id, o])
		);
		for (const f of refunds) orderRow(byId.get(f.orderId)!).salesCents += f.cents;
	}
	return [
		...eventRows.values(),
		...[...orderRows.values()].sort(byLabel),
		...(other ? [other] : [])
	];
}

const byLabel = (a: DayRow, b: DayRow) => a.label.localeCompare(b.label, 'en', { numeric: true });
