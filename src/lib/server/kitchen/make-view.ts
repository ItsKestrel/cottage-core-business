import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items } from '../db/schema';
import { getSettings } from '../settings';
import { UNITS, type UnitId } from '../../units';
import type { Shown } from '../../lot-amount';
import { dayText } from './dates';
import type { LotLocation, LotView } from './lots';
import type { PlanStage } from './make';

// What Make pages are built from. Every shape here is built field by field and carries no money:
// never spread a lot, stage or session into one.

/** Carries a save's warnings to the starting screen it redirects to, for its toast. */
export const WARNINGS_COOKIE = 'make-warnings';

export const timeZoneOf = (db: AppDb) => getSettings(db)?.timezone ?? 'UTC';

/**
 * The unit a made item is read and typed in: batches and count labels as stored, weight and
 * volume in the item's display unit (kg for a dough set up in kg).
 */
export function shownUnit(db: AppDb, itemId: string, unitLabel: string): Shown {
	const dimension = unitLabel === 'g' ? 'mass' : unitLabel === 'ml' ? 'volume' : null;
	if (!dimension) return { label: unitLabel, factor: 1 };
	const item = db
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

export function makeLot(db: AppDb, l: LotView, timeZone: string): MakeLot {
	const day = dayText(l.occurredAt, timeZone).replace(',', '');
	return {
		id: l.id,
		itemName: l.itemName,
		location: l.location,
		remainingBase: l.remainingBase,
		shown: shownUnit(db, l.itemId, l.unitLabel),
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
