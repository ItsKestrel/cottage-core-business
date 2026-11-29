import { and, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import type { AppDb } from '../db';
import { events, lots, productMovements, products, stockMovements, writeOffs } from '../db/schema';
import { avgCostAt } from '../inventory/ledger';
import { productAvgAt } from '../products/stock';
import { getSettings } from '../settings';
import type { Range } from '../../report-period';
import { ymdOf } from './rows';

export type WasteSummary = {
	givenAway: { costCents: number; retailCents: number; qty: number };
	tossed: { costCents: number; retailCents: number; qty: number };
	byProduct: {
		productId: string;
		name: string;
		givenQty: number;
		tossedQty: number;
		costCents: number;
		retailCents: number;
	}[];
	byEvent: { eventId: string | null; name: string; costCents: number; retailCents: number }[];
	lotsTossed: { lotId: string; itemName: string; costCents: number; occurredOn: string }[];
	countAdjustments: { costCents: number; rows: number };
};

const DAY = 86_400_000;

/** A range's UTC window, widened so every business date inside it is covered; filter exactly after. */
function window(r: Range): [number, number] {
	const [fy, fm, fd] = r.from.split('-').map(Number);
	const [ty, tm, td] = r.to.split('-').map(Number);
	return [Date.UTC(fy, fm - 1, fd) - 2 * DAY, Date.UTC(ty, tm - 1, td) + 3 * DAY];
}

/**
 * Giveaways, tossed stock and count adjustments in the range, at cost and at retail value.
 * Information only: none of it feeds Net.
 */
export function wasteSummary(db: AppDb, r: Range): WasteSummary {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const [lo, hi] = window(r);
	const inRange = (at: number) => {
		const d = ymdOf(at, tz);
		return d >= r.from && d <= r.to;
	};

	const offs = db
		.select()
		.from(writeOffs)
		.where(
			and(gte(writeOffs.occurredAt, lo), lt(writeOffs.occurredAt, hi), isNull(writeOffs.voidedAt))
		)
		.all()
		.filter((w) => inRange(w.occurredAt));

	const givenAway = { costCents: 0, retailCents: 0, qty: 0 };
	const tossed = { costCents: 0, retailCents: 0, qty: 0 };
	const productMap = new Map<string, WasteSummary['byProduct'][number]>();
	const eventMap = new Map<string | null, { costCents: number; retailCents: number }>();
	const lotRows: { w: (typeof offs)[number] }[] = [];

	const productIds = [...new Set(offs.flatMap((w) => (w.productId ? [w.productId] : [])))];
	const names = new Map(
		productIds.length === 0
			? []
			: db
					.select({ id: products.id, name: products.name })
					.from(products)
					.where(inArray(products.id, productIds))
					.all()
					.map((p) => [p.id, p.name])
	);

	for (const w of offs) {
		const retail = w.retailCents ?? 0;
		const bucket = w.kind === 'tossed' ? tossed : givenAway;
		bucket.costCents += w.costCents;
		bucket.retailCents += retail;
		const ev = eventMap.get(w.eventId) ?? { costCents: 0, retailCents: 0 };
		ev.costCents += w.costCents;
		ev.retailCents += retail;
		eventMap.set(w.eventId, ev);

		if (w.subject === 'lot') {
			lotRows.push({ w });
			continue;
		}
		// A lot's amount is in base units, so only product write-offs count toward quantity.
		bucket.qty += w.qty;
		if (!w.productId) continue;
		const row = productMap.get(w.productId) ?? {
			productId: w.productId,
			name: names.get(w.productId) ?? 'Unknown product',
			givenQty: 0,
			tossedQty: 0,
			costCents: 0,
			retailCents: 0
		};
		if (w.kind === 'tossed') row.tossedQty += w.qty;
		else row.givenQty += w.qty;
		row.costCents += w.costCents;
		row.retailCents += retail;
		productMap.set(w.productId, row);
	}

	const eventIds = [...eventMap.keys()].filter((id): id is string => id !== null);
	const eventNames = new Map(
		eventIds.length === 0
			? []
			: db
					.select({ id: events.id, name: events.name })
					.from(events)
					.where(inArray(events.id, eventIds))
					.all()
					.map((e) => [e.id, e.name])
	);
	const byEvent = [...eventMap]
		.map(([eventId, v]) => ({
			eventId,
			name: eventId === null ? 'No event' : (eventNames.get(eventId) ?? 'Unknown event'),
			...v
		}))
		.sort(
			(a, b) =>
				Number(a.eventId === null) - Number(b.eventId === null) ||
				b.costCents - a.costCents ||
				a.name.localeCompare(b.name)
		);

	const lotIds = lotRows.flatMap(({ w }) => (w.lotId ? [w.lotId] : []));
	const lotNames = new Map(
		lotIds.length === 0
			? []
			: db
					.select({ id: lots.id, name: lots.itemName })
					.from(lots)
					.where(inArray(lots.id, lotIds))
					.all()
					.map((l) => [l.id, l.name])
	);
	const lotsTossed = lotRows
		.filter(({ w }) => w.kind === 'tossed' && w.lotId)
		.map(({ w }) => ({
			lotId: w.lotId!,
			itemName: lotNames.get(w.lotId!) ?? 'Unknown lot',
			costCents: w.costCents,
			occurredOn: ymdOf(w.occurredAt, tz)
		}));

	// A count's change in stock, valued at the average cost then.
	let adjustCost = 0;
	let adjustRows = 0;
	const adjusts = db
		.select()
		.from(stockMovements)
		.where(
			and(
				eq(stockMovements.type, 'adjustment'),
				gte(stockMovements.occurredAt, lo),
				lt(stockMovements.occurredAt, hi),
				isNull(stockMovements.voidedAt)
			)
		)
		.all()
		.filter((m) => inRange(m.occurredAt));
	for (const m of adjusts) {
		adjustCost += m.qtyBase * avgCostAt(db, m.itemId, m.occurredAt);
		adjustRows++;
	}
	const counts = db
		.select()
		.from(productMovements)
		.where(
			and(
				eq(productMovements.type, 'count'),
				gte(productMovements.occurredAt, lo),
				lt(productMovements.occurredAt, hi),
				isNull(productMovements.voidedAt)
			)
		)
		.all()
		.filter((m) => inRange(m.occurredAt));
	for (const m of counts) {
		adjustCost += (m.freshDelta + m.frozenDelta) * productAvgAt(db, m.productId, m.occurredAt);
		adjustRows++;
	}

	return {
		givenAway,
		tossed,
		byProduct: [...productMap.values()].sort(
			(a, b) => b.costCents - a.costCents || a.name.localeCompare(b.name)
		),
		byEvent,
		lotsTossed,
		countAdjustments: { costCents: adjustCost, rows: adjustRows }
	};
}
