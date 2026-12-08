import { error, fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { products } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import { archiveEvent, getEvent, recordBoothFee } from '../../../../lib/server/events/events';
import {
	copyLastTime,
	lastSameName,
	menuLines,
	setMenuQty,
	soldByProduct
} from '../../../../lib/server/events/menu';
import { rowValues } from '../../../../lib/server/events/form';
import { eventPlan } from '../../../../lib/server/events/plan';
import { planUpcoming } from '../../../../lib/server/events/needs';
import {
	addSupply,
	listSupplies,
	removeSupply,
	setCameBack,
	supplyChoices,
	takeDueSupplies,
	takeSupplies,
	updateSupply,
	type SupplyInput
} from '../../../../lib/server/events/supplies';
import { eventSupplies } from '../../../../lib/server/db/schema';
import { parseAmount } from '../../../../lib/amount';
import type { UnitId } from '../../../../lib/units';
import { eventSaleCount, eventSummary } from '../../../../lib/server/reports/events';
import { getSettings } from '../../../../lib/server/settings';
import { AMOUNT_ERROR, correctTill } from '../../../../lib/server/selling/till';
import { tillAmounts, tillView } from '../../../../lib/server/selling/till-view';
import { tills } from '../../../../lib/server/db/schema';
import { backLabel } from '../../../../lib/server/back-label';
import { safeBack } from '../../../../lib/back-link';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { bpsToPercent } from '../../../../lib/tax-rate';
import { daysAway } from '../../../../lib/order-text';
import type { Actions, PageServerLoad } from './$types';

const fmt = (ymd: string, opts: Intl.DateTimeFormatOptions) =>
	new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(
		new Date(`${ymd}T12:00:00Z`)
	);
/** "Nov 14". */
const shortDay = (ymd: string) => fmt(ymd, { month: 'short', day: 'numeric' });

/** "08:00" as "8 AM", "13:30" as "1:30 PM". */
function clock(hhmm: string): string {
	const [h, m] = hhmm.split(':').map(Number);
	return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

function hours(start: string | null, end: string | null): string | null {
	if (start && end) return `${clock(start)}–${clock(end)}`;
	if (start) return clock(start);
	if (end) return `until ${clock(end)}`;
	return null;
}

/** "Today", "Tomorrow" or "in 4 days"; null once the day has passed. */
function soon(date: string, today: string): string | null {
	if (date < today) return null;
	const t = daysAway(date, today);
	return t.startsWith('in ') ? t : t.charAt(0).toUpperCase() + t.slice(1);
}

/** The product sold most at the event, by quantity; ties go to the name first in order. */
function bestSeller(db: AppDb, eventId: string): string | null {
	const sold = soldByProduct(db, eventId);
	if (!sold.size) return null;
	const names = new Map(
		db
			.select({ id: products.id, name: products.name })
			.from(products)
			.where(inArray(products.id, [...sold.keys()]))
			.all()
			.map((p) => [p.id, p.name])
	);
	let best: { name: string; n: number } | null = null;
	for (const [id, n] of sold) {
		const name = names.get(id);
		if (!name) continue;
		if (!best || n > best.n || (n === best.n && name.localeCompare(best.name) < 0))
			best = { name, n };
	}
	return best?.name ?? null;
}

/** "▲ 8% vs Nov 14"; null with nothing to compare. */
function changeText(now: number, before: number, vs: string): string | null {
	if (now === 0 || before === 0) return null;
	const pct = Math.round((100 * Math.abs(now - before)) / Math.abs(before));
	if (pct === 0) return `— vs ${vs}`;
	return `${now > before ? '▲' : '▼'} ${pct}% vs ${vs}`;
}

/** For-sale, non-archived products not on the menu, with what each sold last time. */
function addableProducts(db: AppDb, eventId: string) {
	const on = new Set(menuLines(db, eventId).map((l) => l.productId));
	const last = lastSameName(db, eventId, { withSales: true });
	const sold = last ? soldByProduct(db, last.id) : new Map<string, number>();
	return db
		.select({ id: products.id, name: products.name })
		.from(products)
		.where(and(eq(products.forSale, true), isNull(products.archivedAt)))
		.orderBy(asc(products.name))
		.all()
		.filter((p) => !on.has(p.id))
		.map((p) => ({ ...p, soldLast: sold.get(p.id) ?? null }));
}

/** A whole number from a form field; NaN for blanks and anything else. */
function wholeNumber(raw: FormDataEntryValue | null): number {
	const t = String(raw ?? '').trim();
	return /^-?\d+$/.test(t) ? Number(t) : NaN;
}

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const e = getEvent(db, params.id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const today = todayYmd(s?.timezone ?? 'UTC');
	// From the event's day on, its supplies are out of stock.
	if (e.date <= today) takeDueSupplies(db, today, Date.now());
	const sum = eventSummary(db, e.id)!;

	const tab = url.searchParams.get('tab') === 'plan' ? ('plan' as const) : ('overview' as const);
	const phase = e.date > today ? 'before' : e.date === today ? 'day' : 'after';
	const backHref = safeBack(url.searchParams.get('back')) ?? '/calendar';

	const subText = [
		fmt(e.date, { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', ''),
		hours(e.startTime, e.endTime),
		e.location,
		soon(e.date, today)
	]
		.filter(Boolean)
		.join(' · ');

	// An upcoming event plans against what the events before it take; a past one, against stock.
	const plan =
		e.date >= today && !e.archivedAt
			? planUpcoming(db, today, { until: e.id }).at(-1)!.plan
			: eventPlan(db, e.id);
	const planCard = plan.productCount
		? {
				productCount: plan.productCount,
				itemCount: plan.itemCount,
				readyCount: plan.readyCount,
				toMakeCount: plan.toMake.length + plan.suppliesToMake.length
			}
		: null;

	const fee = sum.boothFee;
	const boothFee = fee.recorded
		? { text: money(fee.cents), recorded: true, href: `/expenses/${fee.expenseId}` }
		: fee.cents !== null
			? { text: money(fee.cents), recorded: false, href: null }
			: null;

	const last = lastSameName(db, e.id, { withSales: false });
	const lastSum = last ? eventSummary(db, last.id)! : null;
	const lastTime =
		last && lastSum
			? {
					date: last.date,
					dateText: shortDay(last.date),
					href: `/events/${last.id}`,
					salesText: money(lastSum.salesCents),
					profitText: money(lastSum.profitCents),
					bestSeller: bestSeller(db, last.id)
				}
			: null;

	const grossCents = sum.salesCents - sum.cogsCents;
	const tiles =
		phase === 'before'
			? null
			: {
					salesText: money(sum.salesCents),
					changeText:
						last && lastSum
							? changeText(sum.salesCents, lastSum.salesCents, shortDay(last.date))
							: null,
					grossText: money(grossCents),
					grossPctText:
						sum.salesCents > 0
							? `${Math.round((100 * grossCents) / sum.salesCents)}% of sales`
							: 'No sales yet',
					profitText: money(sum.profitCents)
				};

	const count = eventSaleCount(db, e.id);
	const howItWent = {
		salesText: money(sum.salesCents),
		discountText: sum.discountCents > 0 ? money(sum.discountCents) : null,
		cogsText: money(sum.cogsCents),
		writeOffText: money(sum.giveawayCostCents + sum.tossedCostCents),
		suppliesText: sum.suppliesTaken ? money(sum.suppliesCostCents) : null,
		boothFee: fee.recorded
			? { recorded: true, text: money(fee.cents), href: `/expenses/${fee.expenseId}` }
			: { recorded: false, text: fee.cents === null ? null : money(fee.cents), href: null },
		otherText: money(sum.otherExpensesCents),
		profitText: money(sum.profitCents),
		taxText: money(sum.taxCents),
		saleCountText: `${count} ${count === 1 ? 'sale' : 'sales'}`,
		salesHref: `/reports/sales/booth?p=day&d=${e.date}&event=${e.id}`,
		costsMissing: sum.costsMissing
	};

	return {
		id: e.id,
		tab,
		header: {
			name: e.name,
			subText,
			editHref: `/events/${e.id}/edit`,
			backHref,
			backLabel: backLabel(db, backHref)
		},
		editValues: rowValues(e),
		phase,
		plan,
		addable: addableProducts(db, e.id),
		supplies: listSupplies(db, e.id),
		supplyChoices: supplyChoices(db),
		/** Supply lines are taken as they are added from the event's day on. */
		suppliesDue: e.date <= today,
		checkoutHref: phase === 'day' ? '/sell' : null,
		planCard,
		boothFee,
		lastTime,
		tiles,
		howItWent,
		// The cash box: shown from the event's day on, or earlier once a till has been started.
		till:
			phase !== 'before' ||
			db.select({ id: tills.id }).from(tills).where(eq(tills.eventId, e.id)).get()
				? tillView(db, e.id, e.date, money)
				: null,
		details: {
			taxText:
				e.taxRateBps === null ? 'Default rate' : `${bpsToPercent(e.taxRateBps)}% (this event)`,
			boothFeeText: e.boothFeeCents === null ? null : money(e.boothFeeCents),
			notes: e.notes ?? null
		}
	};
};

/** The event being changed, or a 404. */
function liveEvent(id: string) {
	const e = getEvent(getDb(), id);
	if (!e || e.archivedAt !== null) error(404, 'Event not found');
	return e;
}

/** A supply line's id from the form, refused unless it is this event's. */
function ownSupply(eventId: string, data: FormData): string {
	const id = String(data.get('supplyId') ?? '');
	const row = getDb().select().from(eventSupplies).where(eq(eventSupplies.id, id)).get();
	if (!row || row.eventId !== eventId) throw new ValidationError({ supply: 'Supply not found' });
	return id;
}

function supplyInput(data: FormData): SupplyInput {
	const text = (k: string) => String(data.get(k) ?? '').trim();
	return {
		itemId: text('itemId'),
		containers: wholeNumber(text('containers')),
		qtyEach: parseAmount(text('qtyEach')) ?? NaN,
		unit: text('unit') as UnitId
	};
}

type SupplyEvent = {
	params: { id: string };
	request: Request;
	locals?: { user?: { id: string } | null };
};

/** A supply action: validation errors become fail(400, { action, fields, values }). */
function supplyAction(
	action: string,
	fn: (e: { id: string; today: string }, data: FormData, userId: string | null) => void
) {
	return async ({ params, request, locals }: SupplyEvent) => {
		const e = liveEvent(params.id);
		const data = await request.formData();
		const values = Object.fromEntries(
			[...data.entries()].filter((v): v is [string, string] => typeof v[1] === 'string')
		);
		const today = todayYmd(getSettings(getDb())?.timezone ?? 'UTC');
		try {
			fn({ id: e.id, today }, data, locals?.user?.id ?? null);
			return { action, ok: true };
		} catch (err) {
			if (err instanceof ValidationError) return fail(400, { action, fields: err.fields, values });
			throw err;
		}
	};
}

export const actions: Actions = {
	addSupply: supplyAction('addSupply', (e, data, userId) =>
		addSupply(getDb(), e.id, supplyInput(data), { today: e.today, userId, now: Date.now() })
	),
	editSupply: supplyAction('editSupply', (e, data) =>
		updateSupply(getDb(), ownSupply(e.id, data), supplyInput(data))
	),
	removeSupply: supplyAction('removeSupply', (e, data) =>
		removeSupply(getDb(), ownSupply(e.id, data), Date.now())
	),
	takeSupplies: supplyAction('takeSupplies', (e, _data, userId) => {
		takeSupplies(getDb(), e.id, userId, Date.now());
	}),
	cameBack: supplyAction('cameBack', (e, data, userId) => {
		const id = ownSupply(e.id, data);
		const quarters: number[] = [];
		for (let i = 0; data.has(`q${i}`); i++) quarters.push(wholeNumber(data.get(`q${i}`)));
		setCameBack(getDb(), id, quarters, userId, Date.now());
	}),
	boothFee: ({ params, locals }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		try {
			recordBoothFee(db, e.id, locals.user?.id ?? null, Date.now());
		} catch (err) {
			if (err instanceof ValidationError) return fail(400, { boothFeeError: err.message });
			throw err;
		}
		return { boothFeeRecorded: true };
	},
	setQty: async ({ params, request }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		const fd = await request.formData();
		const product = String(fd.get('product') ?? '');
		try {
			setMenuQty(db, e.id, product, wholeNumber(fd.get('qty')));
		} catch (err) {
			if (err instanceof ValidationError) return fail(400, { planError: err.message, product });
			throw err;
		}
		return { planSaved: true };
	},
	copyLast: ({ params }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		return { copied: copyLastTime(db, e.id) };
	},
	till: async ({ params, request, locals }) => {
		const db = getDb();
		const e = getEvent(db, params.id);
		if (!e || e.archivedAt !== null) error(404, 'Event not found');
		const amounts = tillAmounts(await request.formData());
		if (!amounts) return fail(400, { tillError: AMOUNT_ERROR });
		try {
			correctTill(db, {
				eventId: e.id,
				day: e.date,
				...amounts,
				userId: locals.user?.id ?? null,
				now: Date.now()
			});
		} catch (err) {
			if (err instanceof ValidationError)
				return fail(400, { tillError: Object.values(err.fields)[0] ?? AMOUNT_ERROR });
			throw err;
		}
		return { tillSaved: true };
	},
	archive: ({ params }) => {
		archiveEvent(getDb(), params.id);
		redirect(303, '/calendar');
	}
};
