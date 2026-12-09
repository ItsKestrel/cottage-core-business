import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events, saleLines, sales } from '../db/schema';
import type { SaleRow } from '../selling/sales';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { rangeWindow, salesIn, ymdOf } from './rows';

export type BoothFilter = { q?: string; pay?: string; event?: string };

export type BoothSale = {
	id: string;
	occurredAt: number;
	time: string;
	items: string;
	paymentLabel: string;
	eventId: string | null;
	totalCents: number;
	voided: boolean;
};

const LOCALE = 'en-US';
const NO_EVENT = 'No event';

const tzOf = async (db: CoreDb) => (await getSettings(db))?.timezone ?? 'UTC';

async function eventNames(db: CoreDb, ids: string[]): Promise<Map<string, string>> {
	if (ids.length === 0) return new Map();
	return new Map(
		(
			await db
				.select({ id: events.id, name: events.name })
				.from(events)
				.where(inArray(events.id, ids))
				.all()
		).map((e) => [e.id, e.name])
	);
}

const eventIdsOf = (rows: SaleRow[]) => [
	...new Set(rows.flatMap((s) => (s.eventId ? [s.eventId] : [])))
];

/**
 * Booth sales (live, before tax) across the period: by hour of day in the business time zone,
 * by payment label and by event name.
 */
export async function boothTrends(
	db: CoreDb,
	r: Range
): Promise<{
	byHour: { hour: number; salesCents: number; count: number }[];
	byPayment: { label: string; salesCents: number; count: number }[];
	byEvent: { name: string; eventIds: string[]; dates: number; salesCents: number }[];
}> {
	const tz = await tzOf(db);
	const rows = await salesIn(db, r);
	const hourOf = new Intl.DateTimeFormat(LOCALE, {
		timeZone: tz,
		hour: 'numeric',
		hourCycle: 'h23'
	});

	const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, salesCents: 0, count: 0 }));
	const payments = new Map<string, { label: string; salesCents: number; count: number }>();
	const groups = new Map<
		string,
		{ name: string; eventIds: Set<string>; days: Set<string>; salesCents: number }
	>();
	const names = await eventNames(db, eventIdsOf(rows));

	for (const s of rows) {
		const net = s.totalCents - s.taxCents;
		const h = hours[Number(hourOf.format(new Date(s.occurredAt))) % 24];
		h.salesCents += net;
		h.count += 1;

		let p = payments.get(s.paymentLabel);
		if (!p) payments.set(s.paymentLabel, (p = { label: s.paymentLabel, salesCents: 0, count: 0 }));
		p.salesCents += net;
		p.count += 1;

		// Events are grouped by name; the no-event group gets a key no name can take.
		const name = s.eventId ? (names.get(s.eventId) ?? 'Event') : NO_EVENT;
		const key = s.eventId ? `e:${name}` : 'none';
		let g = groups.get(key);
		if (!g) groups.set(key, (g = { name, eventIds: new Set(), days: new Set(), salesCents: 0 }));
		if (s.eventId) g.eventIds.add(s.eventId);
		g.days.add(ymdOf(s.occurredAt, tz));
		g.salesCents += net;
	}

	const used = hours.filter((h) => h.count > 0);
	const byHour = used.length === 0 ? [] : hours.slice(used[0].hour, used[used.length - 1].hour + 1);
	const byPayment = [...payments.values()].sort((a, b) => b.salesCents - a.salesCents);
	const byEvent = [...groups.entries()]
		.sort(([ka, a], [kb, b]) =>
			ka === 'none' ? 1 : kb === 'none' ? -1 : b.salesCents - a.salesCents
		)
		.map(([, g]) => ({
			name: g.name,
			eventIds: [...g.eventIds],
			dates: g.days.size,
			salesCents: g.salesCents
		}));
	return { byHour, byPayment, byEvent };
}

/** Each sale's lines as "2 Choc. chip cookie, 1 Brownie", for the sales in a range's window. */
async function linesBySale(
	db: CoreDb,
	r: Range
): Promise<Map<string, { qty: number; description: string }[]>> {
	const { from: lo, to: hi } = rangeWindow(r);
	const out = new Map<string, { qty: number; description: string }[]>();
	const rows = await db
		.select({ saleId: saleLines.saleId, qty: saleLines.qty, description: saleLines.description })
		.from(saleLines)
		.innerJoin(sales, eq(saleLines.saleId, sales.id))
		.where(and(gte(sales.occurredAt, lo), lt(sales.occurredAt, hi)))
		.orderBy(asc(saleLines.saleId), asc(saleLines.position))
		.all();
	for (const l of rows) {
		let list = out.get(l.saleId);
		if (!list) out.set(l.saleId, (list = []));
		list.push({ qty: l.qty, description: l.description });
	}
	return out;
}

/**
 * The period's booth sales, voided ones included, newest first and grouped by business date.
 * A day's count and amount taken (tax included) leave voided sales out. The filter options are
 * those present in the whole period.
 */
export async function boothList(
	db: CoreDb,
	r: Range,
	f: BoothFilter,
	limit = 500
): Promise<{
	days: {
		ymd: string;
		eventNames: string[];
		count: number;
		takenCents: number;
		sales: BoothSale[];
	}[];
	truncated: boolean;
	payments: string[];
	events: { id: string; name: string }[];
}> {
	const tz = await tzOf(db);
	const all = (await salesIn(db, r, { includeVoided: true })).reverse();
	const names = await eventNames(db, eventIdsOf(all));
	const payments = [...new Set(all.map((s) => s.paymentLabel))].sort((a, b) =>
		a.localeCompare(b, 'en')
	);
	const eventOptions = [...names.entries()]
		.map(([id, name]) => ({ id, name }))
		.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));

	const lines = await linesBySale(db, r);
	const q = (f.q ?? '').trim().toLowerCase();
	const matched = all.filter((s) => {
		if (f.pay && s.paymentLabel !== f.pay) return false;
		if (f.event === 'none' ? s.eventId !== null : f.event && s.eventId !== f.event) return false;
		// A plain substring test, so % and _ are literal.
		if (q && !(lines.get(s.id) ?? []).some((l) => l.description.toLowerCase().includes(q)))
			return false;
		return true;
	});

	const time = new Intl.DateTimeFormat(LOCALE, {
		timeZone: tz,
		hour: 'numeric',
		minute: '2-digit'
	});
	type Day = {
		ymd: string;
		eventNames: string[];
		count: number;
		takenCents: number;
		sales: BoothSale[];
	};
	const days = new Map<string, Day>();
	const shown = new Set(matched.slice(0, limit).map((s) => s.id));
	for (const s of matched) {
		const ymd = ymdOf(s.occurredAt, tz);
		let day = days.get(ymd);
		if (!day) {
			if (!shown.has(s.id)) continue;
			days.set(ymd, (day = { ymd, eventNames: [], count: 0, takenCents: 0, sales: [] }));
		}
		// Day totals cover every matching sale that day, even ones past the limit.
		if (s.voidedAt === null) {
			day.count += 1;
			day.takenCents += s.totalCents;
		}
		if (!shown.has(s.id)) continue;
		const eventName = s.eventId ? (names.get(s.eventId) ?? 'Event') : null;
		if (eventName && !day.eventNames.includes(eventName)) day.eventNames.push(eventName);
		day.sales.push({
			id: s.id,
			occurredAt: s.occurredAt,
			time: time.format(new Date(s.occurredAt)),
			items: (lines.get(s.id) ?? []).map((l) => `${l.qty} ${l.description}`).join(', '),
			paymentLabel: s.paymentLabel,
			eventId: s.eventId,
			totalCents: s.totalCents,
			voided: s.voidedAt !== null
		});
	}
	return {
		days: [...days.values()],
		truncated: matched.length > limit,
		payments,
		events: eventOptions
	};
}
