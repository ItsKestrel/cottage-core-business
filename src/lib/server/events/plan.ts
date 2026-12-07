import { and, eq, inArray } from 'drizzle-orm';
import type { AppDb } from '../db';
import { events, orderLines, orders } from '../db/schema';
import { productContents, type ContentMake } from '../orders/needs';
import { orderTitle } from '../orders/orders';
import { OPEN, heldByProduct, heldFinishedByRecipe } from '../orders/set-aside';
import { packOptions } from '../products/packing';
import { stockByProduct } from '../products/stock';
import { withBack } from '../../back-link';
import { lastSameName, menuLines, soldByProduct } from './menu';

// The Plan tab: what is free to bring to an event once open orders have taken theirs, what is
// short, and whether to package what is made or make more. Orders come first.

export type PlanRow = {
	productId: string;
	name: string;
	bring: number;
	freshFree: number;
	frozenFree: number;
	packagedFree: number;
	/** Packs the Package screen could make now, less custom-order holds; null shows "—". */
	madeFree: number | null;
	soldLast: number | null;
	short: number;
	heldText: string | null;
	archived: boolean;
	forSale: boolean;
};

export type ToMake = {
	productId: string;
	name: string;
	short: number;
	pack: { packs: number; href: string } | null;
	make: {
		recipeId: string;
		recipeName: string;
		batches: number;
		packsPerBatch: number | null;
		href: string;
	} | null;
	text: string;
};

export type EventPlan = {
	rows: PlanRow[];
	toMake: ToMake[];
	productCount: number;
	itemCount: number;
	readyCount: number;
	anyFrozenCounted: boolean;
	canCopy: boolean;
};

const EPSILON = 1e-9;

const empty = (): EventPlan => ({
	rows: [],
	toMake: [],
	productCount: 0,
	itemCount: 0,
	readyCount: 0,
	anyFrozenCounted: false,
	canCopy: false
});

/** For working out several plans together, as the shopping list does. */
export type EventPlanOpts = {
	/** Orders whose unheld lines are counted as made from scratch elsewhere: they take no stock here. */
	madeElsewhere?: Set<string>;
	/** Per product, what earlier events already take: packaged packs, and made-not-packaged packs. */
	taken?: Map<string, { packaged: number; made: number }>;
};

export function eventPlan(db: AppDb, eventId: string, opts: EventPlanOpts = {}): EventPlan {
	const ev = db.select().from(events).where(eq(events.id, eventId)).get();
	if (!ev) return empty();
	const lines = menuLines(db, eventId).filter((l) => l.qty > 0);
	const last = lastSameName(db, eventId, { withSales: true });
	const sold = last ? soldByProduct(db, last.id) : new Map<string, number>();
	if (!lines.length) return { ...empty(), canCopy: last !== null };

	const stock = stockByProduct(db);
	const held = heldByProduct(db);
	const heldFinished = heldFinishedByRecipe(db);
	const upTo = new Map(packOptions(db).products.map((p) => [p.productId, p.upTo]));
	// Open orders' product lines: each holds its set-aside count, and one due by the event needs
	// the rest of it too.
	const orderRows = db
		.select({
			orderId: orders.id,
			number: orders.number,
			customerName: orders.customerName,
			dueDate: orders.dueDate,
			productId: orderLines.productId,
			qty: orderLines.qty,
			setAsideQty: orderLines.setAsideQty
		})
		.from(orderLines)
		.innerJoin(orders, eq(orders.id, orderLines.orderId))
		.where(
			and(
				eq(orderLines.kind, 'product'),
				inArray(
					orderLines.productId,
					lines.map((l) => l.productId)
				),
				inArray(orders.status, [...OPEN])
			)
		)
		.all();

	const back = `/events/${eventId}?tab=plan`;
	const rows: PlanRow[] = [];
	const toMake: ToMake[] = [];
	for (const l of lines) {
		const pid = l.productId;
		let due = 0;
		const takers = new Map<string, { number: number; customerName: string }>();
		for (const o of orderRows) {
			if (o.productId !== pid) continue;
			const need =
				o.dueDate <= ev.date && !opts.madeElsewhere?.has(o.orderId) ? o.qty - o.setAsideQty : 0;
			due += need;
			if (o.setAsideQty > 0 || need > 0) takers.set(o.orderId, o);
		}
		const earlier = opts.taken?.get(pid);
		const take = (held.get(pid) ?? 0) + due + (earlier?.packaged ?? 0);
		const s = stock.get(pid) ?? { fresh: 0, frozen: 0 };
		const freshFree = Math.max(0, s.fresh - take);
		const frozenFree = Math.max(0, s.frozen - Math.max(0, take - s.fresh));
		const packagedFree = freshFree + frozenFree;
		let heldText: string | null = null;
		if (take > 0 && takers.size === 1)
			heldText = `${take} held for ${orderTitle([...takers.values()][0])}`;
		else if (take > 0 && takers.size > 1) heldText = `${take} held for orders`;

		const contents = productContents(db, pid);
		const first: ContentMake | undefined = contents[0];
		let madeFree: number | null = null;
		const packable = upTo.get(pid) ?? 0;
		if (packable > 0 && contents.length) {
			madeFree = Math.max(0, packable - (earlier?.made ?? 0));
			if (contents.length === 1 && first.recipe && first.perBase && first.perBase > 0) {
				const holds = heldFinished.get(first.recipe.id) ?? 0;
				madeFree = Math.max(0, madeFree - Math.floor(holds / first.perBase + EPSILON));
			}
		}
		const bring = l.qty;
		const short = Math.max(0, bring - packagedFree);
		rows.push({
			productId: pid,
			name: l.name,
			bring,
			freshFree,
			frozenFree,
			packagedFree,
			madeFree,
			soldLast: sold.get(pid) ?? null,
			short,
			heldText,
			archived: l.archived,
			forSale: l.forSale
		});
		// An archived or not-for-sale product stays on the menu, but nobody is asked to make it.
		if (short > 0 && !l.archived && l.forSale)
			toMake.push(whatToMake(pid, l.name, short, madeFree, first, back));
	}

	return {
		rows,
		toMake,
		productCount: rows.length,
		itemCount: rows.reduce((n, r) => n + r.bring, 0),
		readyCount: rows.filter((r) => r.short === 0).length,
		anyFrozenCounted: rows.some((r) => r.frozenFree > 0 && r.bring > r.freshFree),
		canCopy: last !== null
	};
}

function whatToMake(
	productId: string,
	name: string,
	short: number,
	madeFree: number | null,
	first: ContentMake | undefined,
	back: string
): ToMake {
	const pack =
		madeFree !== null && madeFree > 0
			? (() => {
					const packs = Math.min(short, madeFree);
					return { packs, href: withBack(`/package?product=${productId}&packs=${packs}`, back) };
				})()
			: null;
	const rest = short - (pack?.packs ?? 0);
	let make: ToMake['make'] = null;
	if (rest > 0 && first?.recipe && first.perBase && first.basePerBatch && first.basePerBatch > 0) {
		const batches = Math.ceil((rest * first.perBase) / first.basePerBatch - EPSILON);
		const packsPerBatch = Math.floor(first.basePerBatch / first.perBase + EPSILON);
		make = {
			recipeId: first.recipe.id,
			recipeName: first.recipe.name,
			batches,
			packsPerBatch: packsPerBatch > 0 ? packsPerBatch : null,
			href: withBack(`/make/${first.recipe.id}/session?from=scratch&batches=${batches}`, back)
		};
	}
	let text = 'No recipe makes this';
	if (pack) text = `${short} short · about ${madeFree} made, not packaged`;
	else if (make)
		text =
			make.packsPerBatch !== null
				? `${short} short · none made · recipe makes ${make.packsPerBatch}`
				: `${short} short · none made`;
	else if (first?.recipe && rest > 0) text = `${short} short · amount can't be worked out yet`;
	return { productId, name, short, pack, make, text };
}
