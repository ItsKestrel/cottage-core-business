import { and, asc, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { items, lots, makeSessionLines, makeSessions, orders, recipeLines } from '../db/schema';
import { ValidationError } from '../errors';
import { avgCostAt, costKnown, recomputeItem, recordDerivedMovement } from '../inventory/ledger';
import { belowZeroWarnings } from '../inventory/present';
import { refreshOrderStatus } from '../orders/status';
import {
	recipeOutline,
	type OutlineLine,
	type OutlineLink,
	type OutlineStage
} from '../recipes/outline';
import { shownText } from '../../lot-amount';
import { ParentDraw } from '../../variants';
import { notBeforeDay } from './dates';
import { createLot, useLot, type LotLocation } from './lots';
import { shownUnit } from './make-view';
import {
	EPSILON,
	canStopAt,
	chainOrder,
	defaultLocation,
	inChain,
	linkNeed,
	resolveStart,
	round9,
	staleWarning,
	storeSetup,
	useAllShown,
	type ResolvedStart,
	type SessionStart,
	type StartLot
} from './make-plan';
import { mapSeq } from '../async';
import { clock, newId } from '../action-scope';

export type LinkChoice =
	| { kind: 'use'; lots: StartLot[] }
	/** `batches` of the linked recipe to make; the amount needed by default. Extra stays stored. */
	| { kind: 'make'; batches?: number };

export type SaveInput = SessionStart & {
	stopStageId: string;
	/** In the stop stage's lot unit: batches, items, g or ml. */
	count: number;
	location: LotLocation;
	separateKits?: boolean;
	/** Keyed by the recipe line id of a linked ingredient (a plan's `lineKey`). */
	links: Record<string, LinkChoice>;
	occurredAt: number;
	userId: string | null;
	/** The order it is made for: stored on the session and every lot it makes. */
	orderId?: string | null;
};

export type SaveResult = { sessionId: string; lotIds: string[]; warnings: string[] };

const LOCATIONS: LotLocation[] = ['pantry', 'fridge', 'freezer'];
const DATE_MESSAGE = "Can't be before the day it was made";
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type Ctx = {
	t: CoreDb;
	links: Record<string, LinkChoice>;
	occurredAt: number;
	userId: string | null;
	orderId: string | null;
	warnings: string[];
	/** Items whose stock moved, recomputed once at the end. */
	touched: Set<string>;
	/** Variants share their parent across the whole save, linked recipes made in it included. */
	draw: ParentDraw;
	/** Parents counted in whole ones, for `draw`. */
	countParents: Set<string>;
};

type Run = {
	recipeId: string;
	batches: number;
	start: ResolvedStart | null;
	stopStageId: string;
	/** Null: store what's expected (a child session). */
	count: number | null;
	/** Null: the item's last-used location. */
	location: LotLocation | null;
	separateKits: boolean;
	parentId: string | null;
};

type Acc = { sessionId: string; cost: number; incomplete: boolean; position: number };

type LotRow = typeof lots.$inferSelect;

async function addLotUse(
	ctx: Ctx,
	acc: Acc,
	row: LotRow,
	qtyBase: number,
	stage: OutlineStage | null
) {
	const id = newId('make-line-lot');
	const unitCost = row.unitCostCents;
	const cost = unitCost === null ? 0 : qtyBase * unitCost;
	if (unitCost === null) acc.incomplete = true;
	await ctx.t
		.insert(makeSessionLines)
		.values({
			id,
			sessionId: acc.sessionId,
			position: acc.position++,
			kind: 'lot',
			stageId: stage?.stageId ?? null,
			stageName: stage?.name ?? null,
			itemId: row.itemId,
			itemName: row.itemName,
			lotId: row.id,
			qty: qtyBase,
			unit: row.unitLabel,
			qtyBase,
			unitCostCents: unitCost,
			costCents: cost
		})
		.run();
	await useLot(ctx.t, {
		lotId: row.id,
		qtyBase,
		occurredAt: ctx.occurredAt,
		userId: ctx.userId,
		makeLineId: id
	});
	acc.cost += cost;
	ctx.touched.add(row.itemId);
}

async function addIngredient(
	ctx: Ctx,
	acc: Acc,
	stage: OutlineStage,
	line: OutlineLine,
	container: { number: number; name: string } | null
) {
	const { t } = ctx;
	const row = (await t.select().from(recipeLines).where(eq(recipeLines.id, line.key)).get())!;
	// A variant line takes only what its parent's earlier variant lines haven't.
	let qtyBase = line.qtyBase;
	if (line.variant && qtyBase !== null) {
		if (line.variant.countParent) ctx.countParents.add(line.itemId);
		qtyBase = ctx.draw.take(line.itemId, qtyBase);
	}
	const unitCost = await avgCostAt(t, line.itemId, ctx.occurredAt);
	const cost = qtyBase === null ? 0 : qtyBase * unitCost;
	if (qtyBase === null || !(await costKnown(t, line.itemId, unitCost))) acc.incomplete = true;
	const parentName = line.variant
		? ((await t.select({ name: items.name }).from(items).where(eq(items.id, line.itemId)).get())
				?.name ?? line.itemName)
		: line.itemName;
	const id = newId('make-line-ingredient');
	await t
		.insert(makeSessionLines)
		.values({
			id,
			sessionId: acc.sessionId,
			position: acc.position++,
			kind: 'ingredient',
			stageId: stage.stageId,
			stageName: stage.name,
			containerNumber: container?.number ?? null,
			containerName: container?.name ?? null,
			itemId: line.itemId,
			itemName: parentName,
			variantId: line.variant?.id ?? null,
			variantName: line.variant?.name ?? null,
			qty: line.qty,
			unit: row.unit,
			qtyBase,
			unitCostCents: unitCost,
			costCents: cost
		})
		.run();
	// An unconvertible line isn't deducted (warn, don't block); it only marks the cost incomplete.
	if (qtyBase !== null && qtyBase > EPSILON)
		await recordDerivedMovement(t, {
			itemId: line.itemId,
			type: 'make',
			qtyBase: -qtyBase,
			unitCostCents: unitCost,
			occurredAt: ctx.occurredAt,
			createdBy: ctx.userId,
			makeLineId: id
		});
	acc.cost += cost;
	ctx.touched.add(line.itemId);
}

async function addExtras(ctx: Ctx, acc: Acc, stage: OutlineStage, batches: number, items: number) {
	const rows = await ctx.t
		.select()
		.from(recipeLines)
		.where(and(eq(recipeLines.stageId, stage.stageId), eq(recipeLines.kind, 'extra')))
		.orderBy(asc(recipeLines.position))
		.all();
	for (const row of rows) {
		const per = row.per === 'item' ? 'item' : 'batch';
		const times = per === 'item' ? items : batches;
		const cost = (row.costCents ?? 0) * times;
		if (row.costCents === null) acc.incomplete = true;
		await ctx.t
			.insert(makeSessionLines)
			.values({
				id: newId('make-line-extra'),
				sessionId: acc.sessionId,
				position: acc.position++,
				kind: 'extra',
				stageId: stage.stageId,
				stageName: stage.name,
				description: row.description,
				qty: times,
				unit: per,
				unitCostCents: row.costCents ?? 0,
				costCents: cost
			})
			.run();
		acc.cost += cost;
	}
}

/**
 * Uses up to `needed` from a child session's lots, straight after it stored them. Making less
 * than needed is a warning, not a refusal.
 */
async function useFromChild(
	ctx: Ctx,
	acc: Acc,
	lotIds: string[],
	needed: number,
	stage: OutlineStage,
	itemName: string
) {
	let left = needed;
	for (const id of lotIds) {
		if (left <= EPSILON) break;
		const row = (await ctx.t.select().from(lots).where(eq(lots.id, id)).get())!;
		const take = Math.min(left, row.remainingBase);
		if (take <= EPSILON) continue;
		await addLotUse(ctx, acc, row, round9(take), stage);
		left -= take;
	}
	if (left > EPSILON) ctx.warnings.push(`Made less ${itemName} than needed`);
}

/** A linked ingredient: lots picked from stock, or a child session made now. */
async function addLink(
	ctx: Ctx,
	acc: Acc,
	stage: OutlineStage,
	link: OutlineLink,
	choice: LinkChoice | undefined,
	/** Batches of the recipe the link line is in. */
	parentBatches: number
) {
	const field = `links.${link.lineKey}`;
	if (choice?.kind === 'use') {
		if (!Array.isArray(choice.lots) || choice.lots.length === 0)
			throw new ValidationError({ [field]: `Pick the ${link.itemName} you're using` });
		for (const l of choice.lots) {
			const row = await ctx.t.select().from(lots).where(eq(lots.id, l?.lotId)).get();
			if (!row || row.itemId !== link.itemId)
				throw new ValidationError({ [field]: `Pick lots of ${link.itemName}` });
			if (!(isNum(l.qtyBase) && l.qtyBase > 0))
				throw new ValidationError({ [field]: 'Enter how much you are using' });
			await addLotUse(ctx, acc, row, await useAllShown(ctx.t, row, l.qtyBase), stage);
		}
		return;
	}
	// Made now, a linked item defaults to whole batches; what isn't needed stays in stock.
	const batches =
		choice?.kind === 'make' && choice.batches !== undefined
			? choice.batches
			: Math.max(1, Math.ceil(round9(link.batches) - EPSILON));
	if (!(isNum(batches) && batches > 0))
		throw new ValidationError({ [field]: 'Enter how many batches' });
	const needed = await linkNeed(ctx.t, link, parentBatches);
	const child = await runRecipe(ctx, {
		recipeId: link.recipeId,
		batches,
		start: null,
		stopStageId: link.stages.at(-1)!.stageId,
		count: null,
		location: null,
		separateKits: false,
		parentId: acc.sessionId
	});
	await useFromChild(ctx, acc, child.lotIds, needed, stage, link.itemName);
}

/** Lot sizes to store: one per whole batch plus the remainder for separate kit sets. */
function pieces(count: number, perBatch: number | null, separate: boolean): number[] {
	if (!separate || !perBatch || count <= perBatch + EPSILON) return [count];
	const whole = Math.floor(count / perBatch + EPSILON);
	const out = Array<number>(whole).fill(perBatch);
	const rest = round9(count - whole * perBatch);
	if (rest > EPSILON) out.push(rest);
	return out;
}

/**
 * Records one session of a recipe: its stages after the start, up to and including the stop.
 * A stop inside a first-stage chain records only that linked recipe's session. Chains and
 * linked ingredients made now become child sessions, used straight away.
 */
async function runRecipe(ctx: Ctx, run: Run): Promise<{ sessionId: string; lotIds: string[] }> {
	const { t } = ctx;
	const outline = await recipeOutline(t, run.recipeId, run.batches);
	if (!outline) throw new ValidationError({ recipe: 'Recipe not found' });
	const stages = outline.blocks;
	const stopIdx = stages.findIndex((s) => s.stageId === run.stopStageId);
	if (stopIdx < 0) {
		const link = stages[0]?.links.find((l) => inChain(l, run.stopStageId));
		if (!link) throw new ValidationError({ stop: 'Choose where to stop' });
		const start = run.start && inChain(link, run.start.stageId) ? run.start : null;
		return await runRecipe(ctx, { ...run, recipeId: link.recipeId, batches: link.batches, start });
	}
	const start = run.start;
	const startIdx = start ? stages.findIndex((s) => s.stageId === start.stageId) : -1;
	const startChain =
		start && startIdx < 0
			? (stages[0]?.links.findIndex((l) => inChain(l, start.stageId)) ?? -1)
			: -1;

	const stop = stages[stopIdx];
	const sessionId = newId('make-session');
	await t
		.insert(makeSessions)
		.values({
			id: sessionId,
			recipeId: run.recipeId,
			recipeName: outline.recipeName,
			parentSessionId: run.parentId,
			orderId: ctx.orderId,
			batches: run.batches,
			startStageId: start?.stageId ?? null,
			stopStageId: stop.stageId,
			stopStageName: stop.name,
			costCents: 0,
			costIncomplete: false,
			occurredAt: ctx.occurredAt,
			createdAt: clock(),
			createdBy: ctx.userId
		})
		.run();
	const acc: Acc = { sessionId, cost: 0, incomplete: false, position: 0 };

	if (start && startIdx >= 0)
		for (const l of start.lots) await addLotUse(ctx, acc, l.row, l.qtyBase, stages[startIdx]);

	for (let i = 0; i <= stopIdx; i++) {
		const s = stages[i];
		if (i <= startIdx) continue;
		for (const [k, link] of s.links.entries()) {
			if (i > 0) {
				await addLink(ctx, acc, s, link, ctx.links[link.lineKey], run.batches);
				continue;
			}
			// A first-stage chain: done before a later start, continued from the start lots, or
			// made now. From scratch it's always made now.
			if (start && k < startChain) continue;
			if (start && k === startChain) {
				const producing = link.stages.at(-1)!;
				if (producing.stageId === start.stageId) {
					for (const l of start.lots) await addLotUse(ctx, acc, l.row, l.qtyBase, s);
					continue;
				}
				const needed = await linkNeed(t, link, run.batches);
				const child = await runRecipe(ctx, {
					recipeId: link.recipeId,
					batches: link.batches,
					start,
					stopStageId: producing.stageId,
					count: null,
					location: null,
					separateKits: false,
					parentId: sessionId
				});
				await useFromChild(ctx, acc, child.lotIds, needed, s, link.itemName);
				continue;
			}
			// From scratch, a first-stage chain is made at exactly the batches needed.
			const choice = start ? ctx.links[link.lineKey] : undefined;
			await addLink(
				ctx,
				acc,
				s,
				link,
				choice ?? { kind: 'make', batches: link.batches },
				run.batches
			);
		}
		for (const c of s.containers) for (const l of c.lines) await addIngredient(ctx, acc, s, l, c);
		for (const l of s.lines) await addIngredient(ctx, acc, s, l, null);
		await addExtras(ctx, acc, s, run.batches, outline.yieldCount);
	}

	const setup = await storeSetup(t, stop.stageId, { sync: true });
	if (!setup) throw new ValidationError({ stop: 'Choose a stage that stores something' });
	if (setup.stale) ctx.warnings.push(staleWarning(setup.itemName));
	const expected = setup.basePerBatch === null ? null : round9(run.batches * setup.basePerBatch);
	const count = run.count ?? expected;
	if (count === null)
		throw new ValidationError({
			count:
				run.count === null
					? `${setup.itemName} needs how much one batch makes`
					: 'Enter how many you made'
		});
	if (run.count !== null && expected !== null && expected > 0)
		if (Math.abs(count - expected) > 0.25 * expected)
			ctx.warnings.push(
				`Expected about ${shownText(expected, await shownUnit(t, setup.itemId, setup.unitLabel))}`
			);

	await t
		.update(makeSessions)
		.set({ costCents: acc.cost, costIncomplete: acc.incomplete })
		.where(eq(makeSessions.id, sessionId))
		.run();
	if (count <= EPSILON) return { sessionId, lotIds: [] };
	const unitCost = acc.cost / count;
	const location = run.location ?? (await defaultLocation(t, setup.itemId, setup.kit));
	const lotIds = await mapSeq(
		pieces(count, setup.basePerBatch, setup.kit && run.separateKits),
		async (madeBase) =>
			await createLot(t, {
				itemId: setup.itemId,
				sessionId,
				madeBase,
				basePerBatch: setup.basePerBatch ?? 0,
				unitLabel: setup.unitLabel,
				unitCostCents: unitCost,
				location,
				kit: setup.kit,
				occurredAt: ctx.occurredAt,
				userId: ctx.userId,
				orderId: ctx.orderId
			})
	);
	return { sessionId, lotIds };
}

/**
 * Saves a Make session in one transaction: deducts the ingredients of the stages made, uses the
 * lots it started from or picked, makes child sessions for linked recipes made now, and stores
 * the output lot(s) at the actual cost of what went in. Warnings never stop the save.
 */
export async function saveSession(db: CoreDb, input: SaveInput): Promise<SaveResult> {
	if (!(isNum(input.count) && input.count >= 0))
		throw new ValidationError({ count: 'Enter how many you made' });
	if (!LOCATIONS.includes(input.location))
		throw new ValidationError({ location: 'Choose pantry, fridge or freezer' });
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const orderId = input.orderId || null;
	return await withTransaction(db, async (t) => {
		if (
			orderId &&
			!(await t.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).get())
		)
			throw new ValidationError({ order: 'Order not found' });
		const { batches, start } = await resolveStart(t, input);
		const order = chainOrder((await recipeOutline(t, input.recipeId, batches))!.blocks);
		const startIdx = start ? order.findIndex((n) => n.stage.stageId === start.stageId) : -1;
		const stopIdx = order.findIndex((n) => n.stage.stageId === input.stopStageId);
		const stop = order[stopIdx];
		if (!stop || !stop.stage.stores || !stop.stage.output)
			throw new ValidationError({ stop: 'Choose where to stop' });
		if (stopIdx <= startIdx)
			throw new ValidationError({ stop: 'Choose a stage after where you started' });
		if (!canStopAt(stop, startIdx >= 0 ? order[startIdx] : null))
			throw new ValidationError({ stop: 'Choose a stage after where you started' });

		// A session dated the same day as a lot it uses is kept just after that lot, so what it
		// stores and uses reads after what it came from; an earlier day is refused.
		const links = input.links ?? {};
		const usedLots = [...(start?.lots.map((l) => l.row) ?? [])];
		for (const c of Object.values(links)) {
			if (c?.kind !== 'use' || !Array.isArray(c.lots)) continue;
			for (const l of c.lots)
				usedLots.push(...(await t.select().from(lots).where(eq(lots.id, l?.lotId)).all()));
		}
		let occurredAt = input.occurredAt;
		for (const row of usedLots)
			occurredAt = await notBeforeDay(t, row.occurredAt, occurredAt, DATE_MESSAGE);

		const countParents = new Set<string>();
		const ctx: Ctx = {
			t,
			links,
			occurredAt,
			userId: input.userId,
			orderId,
			warnings: [],
			touched: new Set(),
			draw: new ParentDraw((id) => countParents.has(id)),
			countParents
		};
		const r = await runRecipe(ctx, {
			recipeId: input.recipeId,
			batches,
			start,
			stopStageId: input.stopStageId,
			count: input.count,
			location: input.location,
			separateKits: input.separateKits === true,
			parentId: null
		});
		for (const itemId of ctx.touched) await recomputeItem(t, itemId);
		if (orderId) await refreshOrderStatus(t, orderId, input.occurredAt);
		return { ...r, warnings: [...ctx.warnings, ...(await belowZeroWarnings(t, ctx.touched))] };
	});
}
