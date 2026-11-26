/**
 * The recipe editor's stage helpers: numbering, the Grouped view's preview and pasted steps.
 * Pure, so they can be unit tested. The preview shapes match the server's recipe outline
 * (src/lib/server/recipes/outline.ts), which a linked recipe's preview comes from.
 */
import { formatQty, UNITS } from './units';

export type PreviewLine = {
	key: string;
	itemName: string;
	qty: number;
	amountText: string;
	unitLabel: string;
	warning: string | null;
};

export type PreviewLink = {
	lineKey: string;
	itemName: string;
	qty: number;
	amountText: string;
	unitLabel: string;
	recipeId: string;
	recipeName: string;
	/** Batches of the linked recipe that make the amount needed. */
	batches: number;
	stages: PreviewStage[];
};

export type PreviewStage = {
	/** Null for the stages of a link inside a later stage: they take no numbers. */
	number: number | null;
	name: string;
	stores: boolean;
	finished: boolean;
	/** `note` follows the unit, such as "(1 batch = 30)". */
	output: { name: string; unitLabel: string; note?: string } | null;
	containers: { number: number; name: string; lines: PreviewLine[] }[];
	lines: PreviewLine[];
	steps: string[];
	links: PreviewLink[];
	/** The number of this stage's first step, counting on from the stages before it. */
	stepStart?: number;
};

/** A made item's producing recipe, at 1 batch, up to the stage that stores the item. */
export type LinkPreview = {
	recipeId: string;
	recipeName: string;
	/** Its ingredient lines up to that stage, for "(N ingredients inside)". */
	ingredientCount: number;
	stages: PreviewStage[];
};

/**
 * How many stage numbers some stages take: each stage, and the stages of the chains linked in
 * the first stage. Links in later stages are ingredients of their stage and take none.
 */
export function stageCount(stages: PreviewStage[]): number {
	return stages.length + (stages[0]?.links ?? []).reduce((n, l) => n + stageCount(l.stages), 0);
}

const scaleLine = <T extends { qty: number; amountText: string }>(l: T, k: number): T => ({
	...l,
	qty: l.qty * k,
	amountText: formatQty(l.qty * k)
});

/** Scales a preview (amounts at 1 batch) to `k` batches. */
export function scaleStages(stages: PreviewStage[], k: number): PreviewStage[] {
	return stages.map((s) => ({
		...s,
		lines: s.lines.map((l) => scaleLine(l, k)),
		containers: s.containers.map((c) => ({ ...c, lines: c.lines.map((l) => scaleLine(l, k)) })),
		links: s.links.map((l) => ({
			...scaleLine(l, k),
			batches: l.batches * k,
			stages: scaleStages(l.stages, k)
		}))
	}));
}

/**
 * Numbers stages in the order they render, as the outline does: the chains linked in the first
 * stage first, then the stages. Links in later stages sit inside their stage, unnumbered, with
 * their own steps from 1. Steps are numbered on across numbered stages (stepStart).
 */
export function renumber(
	stages: PreviewStage[],
	counter: { stage: number; step: number } | null = { stage: 0, step: 0 }
): PreviewStage[] {
	const own = counter ?? { stage: 0, step: 0 };
	return stages.map((s, i) => {
		const links = s.links.map((l) => ({
			...l,
			stages: renumber(l.stages, counter && i === 0 ? counter : null)
		}));
		const stepStart = own.step + 1;
		own.step += s.steps.length;
		return { ...s, links, number: counter ? ++counter.stage : null, stepStart };
	});
}

/** A stage chip's text: "3 Roll & cut · stores", "5 Decorate · finished" or "1 Prep". */
export function stageChipLabel(
	number: number,
	name: string,
	stores: boolean,
	finished: boolean
): string {
	const n = name.trim() || 'Unnamed';
	if (finished) return `${number} ${n} · finished`;
	return stores ? `${number} ${n} · stores` : `${number} ${n}`;
}

/** A count word's plural, for "in cookies": simple English rules, enough for unit names. */
export function plural(word: string): string {
	const w = word.trim();
	if (!w || /s$/i.test(w)) return w;
	if (/(x|z|ch|sh)$/i.test(w)) return `${w}es`;
	if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;
	return `${w}s`;
}

const MEASURE_LABELS = new Set(
	Object.values(UNITS)
		.filter((u) => u.dimension === 'mass' || u.dimension === 'volume')
		.map((u) => u.label)
);

/** "in batches", "in cookies", "in g": weights and volumes keep their symbol. */
export function inUnit(label: string): string {
	return `in ${MEASURE_LABELS.has(label) ? label : plural(label)}`;
}

/**
 * Pasted text as steps: one per non-blank line, with list numbers and bullets ("1.", "2)",
 * "-", "*") taken off the front.
 */
export function splitSteps(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((l) => l.replace(/^\s*(?:\d+\s*[.)]|[-*•])\s+/, '').trim())
		.filter(Boolean);
}

/**
 * The default name of what a stage stores, as the server gives it: "<Recipe> - <Stage>", or
 * "<Recipe>" for the finished stage. ASCII hyphen, per the copy rules.
 */
export function defaultOutputName(recipe: string, stage: string, finished: boolean): string {
	return finished ? recipe : `${recipe} - ${stage}`;
}
