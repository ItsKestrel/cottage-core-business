import { eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, recipeLines } from '../db/schema';
import { unitsOf } from '../recipes/links';
import { recipeWarnings, type WarningLine } from '../../recipe-cost';
import { getSettings } from '../settings';
import { UNITS, type UnitId } from '../../units';
import { shownText, type Shown } from '../../lot-amount';
import { dayText } from './dates';
import { getLot, type LotLocation, type LotView } from './lots';
import type { PlanStage, SessionPlan } from './make';
import { mapSeq } from '../async';

// What Make pages are built from. Every shape here is built field by field and carries no money:
// never spread a lot, stage or session into one.

/** Carries a save's warnings to the starting screen it redirects to, for its toast. */
export const WARNINGS_COOKIE = 'make-warnings';

export const timeZoneOf = async (db: CoreDb) => (await getSettings(db))?.timezone ?? 'UTC';

/**
 * The unit a made item is read and typed in: batches and count labels as stored, weight and
 * volume in the item's display unit (kg for a dough set up in kg).
 */
export async function shownUnit(db: CoreDb, itemId: string, unitLabel: string): Promise<Shown> {
	const dimension = unitLabel === 'g' ? 'mass' : unitLabel === 'ml' ? 'volume' : null;
	if (!dimension) return { label: unitLabel, factor: 1 };
	const item = await db
		.select({ displayUnit: items.displayUnit })
		.from(items)
		.where(eq(items.id, itemId))
		.get();
	const u = item ? UNITS[item.displayUnit as UnitId] : undefined;
	return u && u.dimension === dimension
		? { label: u.label, factor: u.toBase }
		: { label: unitLabel, factor: 1 };
}

export type MakeLot = {
	id: string;
	itemName: string;
	location: LotLocation;
	remainingBase: number;
	shown: Shown;
	/** "Made Wed Nov 25", or "Prepped ..." for a kit. */
	dateText: string;
	/** "Wed Nov 25". */
	dayText: string;
	kit: boolean;
};

export async function makeLot(db: CoreDb, l: LotView, timeZone: string): Promise<MakeLot> {
	const day = dayText(l.occurredAt, timeZone).replace(',', '');
	return {
		id: l.id,
		itemName: l.itemName,
		location: l.location,
		remainingBase: l.remainingBase,
		shown: await shownUnit(db, l.itemId, l.unitLabel),
		dateText: `${l.kit ? 'Prepped' : 'Made'} ${day}`,
		dayText: day,
		kit: l.kit
	};
}

export type MakeLine = { key: string; itemName: string; qty: number; unitLabel: string };

export type MakeStage = {
	stageId: string;
	number: number | null;
	name: string;
	recipeName: string;
	done: boolean;
	/** Stores a kit: its session view starts on 1 batch. */
	kit: boolean;
	containers: { number: number; name: string; lines: MakeLine[] }[];
	lines: MakeLine[];
	steps: string[];
	links: MakeLink[];
};

export type MakeLink = {
	lineKey: string;
	itemName: string;
	recipeName: string;
	qty: number;
	unitLabel: string;
	/** Batches of the linked recipe its stages are scaled to: the amount needed. */
	batches: number;
	/** A chain the recipe starts from (its stages are numbered) rather than an ingredient. */
	chain: boolean;
	stages: MakeStage[];
};

const lineOf = (l: {
	key: string;
	itemName: string;
	qty: number;
	unitLabel: string;
}): MakeLine => ({ key: l.key, itemName: l.itemName, qty: l.qty, unitLabel: l.unitLabel });

export function makeStage(s: PlanStage): MakeStage {
	return {
		stageId: s.stageId,
		number: s.number,
		name: s.name,
		recipeName: s.recipeName,
		done: s.done,
		kit: s.stores && s.kit,
		containers: s.containers.map((c) => ({
			number: c.number,
			name: c.name,
			lines: c.lines.map(lineOf)
		})),
		lines: s.lines.map(lineOf),
		steps: [...s.steps],
		links: s.links.map((l) => ({
			lineKey: l.lineKey,
			itemName: l.itemName,
			recipeName: l.recipeName,
			qty: l.qty,
			unitLabel: l.unitLabel,
			batches: l.batches,
			chain: l.stages[0]?.number != null,
			stages: l.stages.map(makeStage)
		}))
	};
}

/**
 * What to check before making, for the stages a session has left at its scale: ingredients short
 * on hand and lines whose unit can't be used. Text only, no money. A linked item still to choose
 * (use on hand or make now) is left out; one that's always made now is counted.
 */
export async function sessionWarnings(db: CoreDb, plan: SessionPlan): Promise<string[]> {
	const choices = new Set(plan.linkChoices.map((c) => c.lineKey));
	const messages: string[] = [];
	const lines: WarningLine[] = [];
	const walk = async (stages: PlanStage[]) => {
		for (const s of stages) {
			for (const l of s.links) if (!choices.has(l.lineKey)) await walk(l.stages);
			if (s.done) continue;
			for (const l of [...s.containers.flatMap((c) => c.lines), ...s.lines]) {
				if (l.warning) {
					messages.push(l.warning);
					continue;
				}
				const item = await db.select().from(items).where(eq(items.id, l.itemId)).get();
				const row = await db.select().from(recipeLines).where(eq(recipeLines.id, l.key)).get();
				if (!item || !row || item.kind === 'made') continue;
				if (l.variant) {
					// Its parent's line, needing what the variant takes of it at these batches.
					lines.push({
						kind: 'ingredient',
						itemId: item.id,
						itemName: item.name,
						qty: l.qty,
						unit: item.displayUnit as UnitId,
						per: 'batch',
						units: unitsOf(item),
						onHandBase: item.onHandBase,
						untracked: item.untracked,
						variant: {
							name: l.variant.name,
							parentBase: l.qtyBase,
							countParent: l.variant.countParent
						}
					});
					continue;
				}
				lines.push({
					kind: item.kind === 'packaging' ? 'packaging' : 'ingredient',
					itemId: item.id,
					itemName: item.name,
					qty: l.qty,
					unit: row.unit as UnitId,
					per: 'batch',
					units: unitsOf(item),
					onHandBase: item.onHandBase,
					untracked: item.untracked
				});
			}
		}
	};
	await walk(plan.blocks);
	messages.push(...recipeWarnings(lines, 1, 1).map((w) => w.message));
	return [...new Set(messages)];
}

/**
 * What a save just stored ("Stored 46 cookies ..."), from ?made=, and its warnings, for the
 * toast on the page it redirects to (Make's starting screen, or the order it was made for).
 */
export async function storedToast(
	db: CoreDb,
	made: string | null,
	rawWarnings: string | undefined
) {
	let warnings: string[] = [];
	try {
		const parsed: unknown = rawWarnings ? JSON.parse(rawWarnings) : [];
		if (Array.isArray(parsed)) warnings = parsed.filter((w) => typeof w === 'string').slice(0, 10);
	} catch {
		// A cookie that isn't ours: no warnings.
	}
	if (made === null && !warnings.length) return null;
	const totals = new Map<string, { base: number; itemId: string; unitLabel: string }>();
	for (const id of (made ?? '').split(',').slice(0, 50)) {
		const lot = id ? await getLot(db, id) : null;
		if (!lot || lot.voided) continue;
		const t = totals.get(lot.itemName) ?? { base: 0, itemId: lot.itemId, unitLabel: lot.unitLabel };
		t.base += lot.madeBase;
		totals.set(lot.itemName, t);
	}
	const parts = await mapSeq(
		[...totals],
		async ([name, t]) => `${shownText(t.base, await shownUnit(db, t.itemId, t.unitLabel))} ${name}`
	);
	return { message: parts.length ? `Stored ${parts.join(', ')}` : 'Saved', warnings };
}
