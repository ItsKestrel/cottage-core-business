import { areaOfPath, can, type Area } from '../../lib/areas';
import { withBack } from '../../lib/back-link';
import { getDb, type AppDb } from '../../lib/server/db';
import { asc, isNotNull } from 'drizzle-orm';
import { products, recipes, users } from '../../lib/core/db/schema';
import { producingStage } from '../../lib/core/recipes/links';
import { getSettings } from '../../lib/core/settings';
import { businessDate, monthLabel, todayYmd, ymdText } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { salesSummary } from '../../lib/core/reports/sales';
import { cashFlow } from '../../lib/core/reports/cash';
import { listItems, type Item } from '../../lib/core/inventory/items';
import { itemView } from '../../lib/core/inventory/present';
import { lowStock, plannedShortfalls } from '../../lib/core/inventory/shopping';
import { listEvents } from '../../lib/core/events/events';
import { listOrders, orderTitle } from '../../lib/core/orders/orders';
import { STATUS_TEXT, balanceText, shortDay, timeText } from '../../lib/order-text';
import { UNITS, formatQty, fromBase } from '../../lib/units';
import { openLots, type LotLocation } from '../../lib/core/kitchen/lots';
import { finishedItemIds, packOptions } from '../../lib/core/products/packing';
import { heldText } from '../../lib/held-stock';
import { heldByProduct } from '../../lib/core/orders/set-aside';
import { listProducts } from '../../lib/core/products/products';
import { stockByProduct } from '../../lib/core/products/stock';
import {
	copyDir,
	readState,
	STATE_UNREADABLE,
	type BackupState
} from '../../lib/server/backup/state';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

// Fixed locale for now so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const PLACE: Record<LotLocation, string> = {
	pantry: 'Pantry',
	fridge: 'Fridge',
	freezer: 'Freezer'
};
/** "an order", "3 orders", or '' for none. */
const counted = (n: number, one: string, many: string) =>
	n === 0 ? '' : n === 1 ? one : `${n} ${many}`;

const LIST_MAX = 5;
const EVENTS_MAX = 2;
/** "Sat Dec 13": the short date without the comma. */

/**
 * Open lots of made items not at a recipe's Finished stage, one row per producing recipe: the recipe with the
 * oldest lot first, and its lots oldest first.
 */
async function inProgressRows(db: AppDb, finishedIds: Set<string>) {
	const names = new Map(
		db
			.select({ id: recipes.id, name: recipes.name })
			.from(recipes)
			.all()
			.map((r) => [r.id, r.name])
	);
	const rows = new Map<string, { recipeId: string | null; name: string; parts: string[] }>();
	for (const l of await openLots(db)) {
		if (finishedIds.has(l.itemId)) continue;
		const recipeId = (await producingStage(db, l.itemId))?.recipeId ?? l.recipeId;
		const key = recipeId ?? `item:${l.itemId}`;
		const name = (recipeId && names.get(recipeId)) || l.itemName;
		let row = rows.get(key);
		if (!row) rows.set(key, (row = { recipeId, name, parts: [] }));
		// "Sugar cookie dough - Bulk dough" reads as "Bulk dough" inside its recipe's row.
		const item = l.itemName.startsWith(`${name} - `)
			? l.itemName.slice(name.length + 3)
			: l.itemName;
		row.parts.push(`${l.amountText} ${item} (${PLACE[l.location]})`);
	}
	return [...rows].map(([key, r]) => ({
		id: r.recipeId ?? key,
		text: `${r.name} - ${r.parts.join(', ')}`,
		href: r.recipeId ? withBack(`/make/${r.recipeId}`, '/') : '/make'
	}));
}

const BACKUP_STALE_MS = 48 * 3_600_000;

/** Plain-language warnings for the Backups card; empty when backups are healthy. */
function backupWarnings(db: AppDb, timezone: string): string[] {
	let state: BackupState;
	try {
		state = readState();
	} catch {
		return [STATE_UNREADABLE];
	}
	const now = Date.now();
	const out: string[] = [];
	const firstUser = db
		.select({ createdAt: users.createdAt })
		.from(users)
		.orderBy(asc(users.createdAt))
		.get();
	if (state.lastSuccessAt !== null) {
		if (now - state.lastSuccessAt > BACKUP_STALE_MS) {
			const d = businessDate(new Date(state.lastSuccessAt), timezone);
			const ymd = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
			out.push(`Backups haven't run since ${ymdText(ymd, LOCALE)}`);
		}
	} else if (firstUser && now - firstUser.createdAt > BACKUP_STALE_MS) {
		out.push("Backups haven't run yet");
	}
	// a failed before-update backup records the same failure twice; it is told once, below
	const sameAsBeforeUpdate =
		state.beforeUpdateFailure !== null && state.lastFailure === state.beforeUpdateFailure;
	if (
		state.lastFailureAt !== null &&
		state.lastFailureAt > (state.lastSuccessAt ?? 0) &&
		!sameAsBeforeUpdate
	)
		out.push(`Last backup failed: ${state.lastFailure ?? 'unknown error'}`);
	if (copyDir() && state.copyOk === false) out.push("Couldn't copy the backup to your NAS");
	if (state.beforeUpdateFailure)
		out.push(`The backup before the last update failed: ${state.beforeUpdateFailure}`);
	return out;
}

/** The big buttons at the top of Home: those whose page is in one of the user's areas. */
const QUICK = [
	{ href: '/sell', label: 'New sale' },
	{ href: '/expenses/new', label: 'Add expense' },
	{ href: '/make', label: 'Make' },
	{ href: '/package', label: 'Package' },
	{ href: '/orders/new', label: 'New order' }
];
const quickFor = (areas: readonly Area[]) =>
	QUICK.filter((q) => {
		const area = areaOfPath(q.href);
		return area !== null && can(areas, area);
	});

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => {
		const areas = locals.user?.areas ?? [];
		const orders = can(areas, 'orders');
		const kitchen = can(areas, 'kitchen');
		const inventory = can(areas, 'inventory');
		const money = can(areas, 'money');
		const admin = can(areas, 'admin');
		const db = getDb();
		const s = await getSettings(db);
		const timezone = s?.timezone ?? 'UTC';
		const currency = s?.currency ?? 'USD';
		const today = businessDate(new Date(), timezone);
		const month = `${today.year}-${String(today.month).padStart(2, '0')}`;
		const todayIso = `${month}-${String(today.day).padStart(2, '0')}`;
		// The same functions Reports uses, for the month to date.
		const range = { from: `${month}-01`, to: todayIso };
		const summary = money ? await salesSummary(db, range) : null;
		const salesCents = summary?.salesCents ?? 0;
		// Costs are real cents: round as Reports does so the two screens agree to the cent.
		const grossProfitCents = Math.round(summary?.grossProfitCents ?? 0);
		const netCents = money ? (await cashFlow(db, range)).netCents : 0;
		const low = inventory ? await lowStock(db) : [];
		// Finished items (and anything a product packs) are ready to package. Everything not
		// finished is in progress, even a dough a product packs: usable either way.
		const ready = kitchen ? (await packOptions(db)).ready : [];
		const progress = kitchen ? await inProgressRows(db, new Set(await finishedItemIds(db))) : [];
		// Make lines first (only you can make them), then items short for confirmed orders and upcoming
		// events (they have a date), then the rest to buy. An item both below its minimum and short for
		// a plan shows once, as the plan line.
		const shortForOrders = inventory ? await plannedShortfalls(db, todayYmd(timezone)) : [];
		const orderItemIds = new Set(shortForOrders.map((o) => o.itemId));
		const allItems = await listItems(db);
		const items = new Map(inventory ? allItems.map((i) => [i.id, i]) : []);
		type Row = {
			item: Item;
			action: 'buy' | 'make';
			recipeId: string | null;
			shortText: string | null;
		};
		const lowRows: Row[] = [
			...low
				.filter((l) => l.action === 'make')
				.map((l) => ({ item: l.item, action: l.action, recipeId: l.recipeId, shortText: null })),
			...shortForOrders.flatMap((o): Row[] => {
				const item = items.get(o.itemId);
				if (!item) return [];
				const amount = `${formatQty(fromBase(o.shortBase, item.displayUnit, item))} ${UNITS[item.displayUnit].label}`;
				return [
					{
						item,
						action: 'buy',
						recipeId: null,
						// Order names can be customers': only a user with Orders sees them.
						shortText: `short ${amount} for ${
							orders
								? [...o.orders, ...o.events].join(', ')
								: [
										counted(o.orders.length, 'an order', 'orders'),
										counted(o.events.length, 'an event', 'events')
									]
										.filter(Boolean)
										.join(' and ')
						}`
					}
				];
			}),
			...low
				.filter((l) => l.action === 'buy' && !orderItemIds.has(l.item.id))
				.map((l) => ({ item: l.item, action: l.action, recipeId: null, shortText: null }))
		];
		const lowShown = lowRows.slice(0, LIST_MAX);
		const runningLowCount = lowRows.length;
		const todayDate = todayYmd(timezone);
		const open = orders ? await listOrders(db, { status: 'open', today: todayDate }) : [];
		const ordersDue = open.slice(0, LIST_MAX).map((o) => ({
			id: o.id,
			title: orderTitle(o),
			dueText: [shortDay(o.dueDate), o.dueTime ? timeText(o.dueTime) : null]
				.filter(Boolean)
				.join(' '),
			statusText: STATUS_TEXT[o.status],
			balanceText: balanceText(o.balanceCents, (c) => formatMoney(c, currency, LOCALE)),
			overdue: o.overdue
		}));
		const upcoming = (orders ? (await listEvents(db)).upcoming : [])
			.slice(0, EVENTS_MAX)
			.map((e) => ({ id: e.id, name: e.name, dateText: shortDay(e.date) }));
		// Products are Kitchen's: without it none of their stock is looked up.
		const stock = kitchen ? await stockByProduct(db) : new Map<string, never>();
		const held = kitchen ? await heldByProduct(db) : new Map<string, number>();
		const flagged = new Set(
			kitchen
				? db
						.select({ id: products.id })
						.from(products)
						.where(isNotNull(products.needsCountAt))
						.all()
						.map((r) => r.id)
				: []
		);
		const readyToSell = (kitchen ? await listProducts(db) : [])
			.map((p) => ({ p, s: stock.get(p.id) }))
			.filter(({ s }) => s && (s.fresh !== 0 || s.frozen !== 0))
			.map(({ p, s }) => ({
				id: p.id,
				needsCount: flagged.has(p.id),
				text: `${p.name} - ${s!.fresh} fresh${s!.frozen !== 0 ? ` · ${s!.frozen} frozen` : ''}${heldText(held.get(p.id) ?? 0)}`
			}));
		return {
			quick: quickFor(areas),
			show: { orders, kitchen, inventory, money, admin },
			backupWarnings: admin ? backupWarnings(db, timezone) : [],
			hasItems: allItems.length > 0,
			readyToSell,
			inProgress: progress.slice(0, LIST_MAX),
			inProgressMore: Math.max(0, progress.length - LIST_MAX),
			readyToPackage: ready.map((r) => ({
				itemId: r.itemId,
				text: `${r.itemName} - ${r.amountText}`
			})),
			runningLowCount,
			runningLowMore: runningLowCount - lowShown.length,
			ordersDue,
			ordersDueMore: Math.max(0, open.length - LIST_MAX),
			upcoming,
			runningLow: lowShown.map((l) => {
				const v = itemView(l.item, currency);
				// Make pages are Kitchen's: without it a make line opens the item instead.
				const href =
					l.action === 'make'
						? !kitchen
							? `/inventory/${l.item.id}`
							: l.recipeId
								? withBack(`/make/${l.recipeId}`, '/')
								: '/make'
						: '/inventory/shopping';
				return {
					id: v.id,
					name: v.name,
					onHandText: v.onHandText,
					minimumText: v.minimumText,
					action: l.action,
					shortText: l.shortText,
					href
				};
			}),
			monthLabel: monthLabel(new Date(), timezone, LOCALE),
			currency,
			salesCents,
			grossProfitCents,
			netCents,
			reportsHref: `/reports?p=month&d=${todayIso}`,
			salesText: formatMoney(salesCents, currency, LOCALE),
			grossProfitText: formatMoney(grossProfitCents, currency, LOCALE),
			netText: formatMoney(netCents, currency, LOCALE)
		};
	});
