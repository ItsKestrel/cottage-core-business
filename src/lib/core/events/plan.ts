import { and, eq, inArray } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { events, items, orderLines, orders } from '../db/schema';
import { productContents, type ContentMake } from '../orders/needs';
import { orderTitle } from '../orders/orders';
import { OPEN, heldByProduct, heldFinishedByRecipe } from '../orders/set-aside';
import { packOptions } from '../products/packing';
import { stockByProduct } from '../products/stock';
import { withBack } from '../../back-link';
import { makeFor } from '../kitchen/make-for';
import { UNITS, formatQty, fromBase, type UnitId } from '../../units';
import { unitsOf } from '../recipes/links';
import { lastSameName, menuLines, soldByProduct } from './menu';
import { plannedSupplies } from './supplies';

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

/** A made item the event's planned supplies are short of. */
export type SupplyToMake = {
	itemId: string;
	name: string;
	shortBase: number;
	/** "400 ml short · make 1 batch", or "… · no recipe makes it". */
	text: string;
	make: { recipeId: string; recipeName: string; batches: number; href: string } | null;
};

export type EventPlan = {
	rows: PlanRow[];
	toMake: ToMake[];
	suppliesToMake: SupplyToMake[];
	/** The supply lines not taken yet, as amounts of their items. */
	plannedSupplies: { itemId: string; qtyBase: number }[];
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
	suppliesToMake: [],
	plannedSupplies: [],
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
	/** Per made item, what earlier events' planned supplies already take of its stock. */
	suppliesTaken?: Map<string, number>;
};

export async function eventPlan(
	db: CoreDb,
	eventId: string,
	opts: EventPlanOpts = {}
): Promise<EventPlan> {
	const ev = await db.select().from(events).where(eq(events.id, eventId)).get();
	if (!ev) return empty();
	const lines = (await menuLines(db, eventId)).filter((l) => l.qty > 0);
	const last = await lastSameName(db, eventId, { withSales: true });
	const sold = last ? await soldByProduct(db, last.id) : new Map<string, number>();
	const back = `/events/${eventId}?tab=plan`;
	const planned = await plannedSupplies(db, eventId);
	const supplies = {
		plannedSupplies: planned,
		suppliesToMake: await suppliesToMake(db, planned, opts, back)
	};
	if (!lines.length) return { ...empty(), ...supplies, canCopy: last !== null };

	const stock = await stockByProduct(db);
	const held = await heldByProduct(db);
	const heldFinished = await heldFinishedByRecipe(db);
	const upTo = new Map((await packOptions(db)).products.map((p) => [p.productId, p.upTo]));
	// Open orders' product lines: each holds its set-aside count, and one due by the event needs
	// the rest of it too.
	const orderRows = await db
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
		// Held for orders only: what earlier events bring is not held for anyone.
		const forOrders = (held.get(pid) ?? 0) + due;
		let heldText: string | null = null;
		if (forOrders > 0 && takers.size === 1)
			heldText = `${forOrders} held for ${orderTitle([...takers.values()][0])}`;
		else if (forOrders > 0 && takers.size > 1) heldText = `${forOrders} held for orders`;

		const contents = await productContents(db, pid);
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
		...supplies,
		productCount: rows.length,
		itemCount: rows.reduce((n, r) => n + r.bring, 0),
		readyCount: rows.filter((r) => r.short === 0).length,
		anyFrozenCounted: rows.some((r) => r.frozenFree > 0 && r.bring > r.freshFree),
		canCopy: last !== null
	};
}

/** The made items the planned supplies need more of than is free in stock, with what to make. */
async function suppliesToMake(
	db: CoreDb,
	planned: { itemId: string; qtyBase: number }[],
	opts: EventPlanOpts,
	back: string
): Promise<SupplyToMake[]> {
	const wanted = new Map<string, number>();
	for (const p of planned) wanted.set(p.itemId, (wanted.get(p.itemId) ?? 0) + p.qtyBase);
	const out: SupplyToMake[] = [];
	for (const [itemId, base] of wanted) {
		const item = await db.select().from(items).where(eq(items.id, itemId)).get();
		if (!item || item.kind !== 'made' || item.untracked) continue;
		const free = Math.max(0, item.onHandBase - (opts.suppliesTaken?.get(itemId) ?? 0));
		const shortBase = Math.round((base - free) * 1e9) / 1e9;
		if (!(shortBase > EPSILON)) continue;
		const unit = item.displayUnit as UnitId;
		const shortText = `${formatQty(fromBase(shortBase, unit, unitsOf(item)))} ${UNITS[unit].label} short`;
		const m = await makeFor(db, itemId, shortBase);
		out.push({
			itemId,
			name: item.name,
			shortBase,
			text: m
				? `${shortText} · make ${m.batches} ${m.batches === 1 ? 'batch' : 'batches'}`
				: `${shortText} · no recipe makes it`,
			make: m
				? {
						recipeId: m.recipeId,
						recipeName: m.recipeName,
						batches: m.batches,
						href: withBack(`/make/${m.recipeId}/session?from=scratch&batches=${m.batches}`, back)
					}
				: null
		});
	}
	return out;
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
