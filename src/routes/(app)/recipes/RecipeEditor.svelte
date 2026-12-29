<script lang="ts" module>
	import {
		newRecipeDraft,
		type RecipeDraft,
		type RecipeLineDraft,
		type StageDraft
	} from '../../../lib/recipe-draft';
	import { UNITS, type ItemUnits, type UnitId } from '../../../lib/units';
	// One definition of "add a new one", shared by the item cell and the badges.
	import { NEW } from '../../../lib/components/ItemCombobox.svelte';
	import type { VariantOf } from '../../../lib/variants';

	export type EditorItem = {
		id: string;
		name: string;
		kind: 'ingredient' | 'packaging' | 'supply' | 'made';
		/** Made items: the recipe that stores it. */
		madeIn: string | null;
		units: ItemUnits;
		unitOptions: { id: UnitId; label: string }[];
		displayUnit: UnitId;
		centsPerBase: number;
		hasCost: boolean;
		onHandBase: number;
		/** Optional so tests and older callers can leave it out: absent means tracked. */
		untracked?: boolean;
		archived: boolean;
		/** A variant: the parent it comes from ("Egg yolk · from Egg"). */
		from?: string;
		/** A variant: its parent's figures; its cost and stock go through the parent. */
		variantOf?: VariantOf;
	};

	export type ItemLine = {
		key: string;
		kind: 'ingredient';
		/** '' (none yet), an item id, or NEW. */
		itemId: string;
		newName: string;
		/** A new item: how it is bought. '' follows the recipe unit's dimension. */
		buyAs: '' | 'count' | 'mass' | 'volume';
		/** A new item: grams that one recipe unit (or cup, or each) weighs. */
		grams: string;
		amount: string;
		unit: string;
		/** '' = no container, else a container key. */
		container: string;
		/** A stage key. A line in a container is always in the container's stage. */
		stage: string;
	};
	export type ExtraLine = {
		key: string;
		kind: 'extra';
		description: string;
		cost: string;
		per: 'batch' | 'item';
		stage: string;
	};
	export type Line = ItemLine | ExtraLine;

	/** Parses the draft the server echoed back, or null. */
	export function parseDraft(json: string | undefined): RecipeDraft | null {
		if (!json) return null;
		try {
			const v: unknown = JSON.parse(json);
			return v && typeof v === 'object' && Array.isArray((v as RecipeDraft).lines)
				? (v as RecipeDraft)
				: null;
		} catch {
			return null;
		}
	}

	export function fromDraft(d: RecipeLineDraft): Line {
		if (d.kind === 'extra') return { ...d };
		return {
			key: d.key,
			kind: 'ingredient',
			itemId: d.newItem ? NEW : d.itemId,
			newName: d.newItem?.name ?? '',
			buyAs: d.newItem?.buyAs ?? '',
			grams: d.newItem?.grams ?? '',
			amount: d.amount,
			unit: d.unit,
			container: d.container ?? '',
			stage: d.stage
		};
	}

	/** The dimension a recipe unit measures, when a new item can be bought that way. */
	export function recipeDimension(unit: string): 'count' | 'mass' | 'volume' | '' {
		if (!Object.hasOwn(UNITS, unit)) return '';
		const d = UNITS[unit as UnitId].dimension;
		return d === 'count' || d === 'mass' || d === 'volume' ? d : '';
	}

	/**
	 * What to ask about weight for a new item bought differently from how the recipe measures it:
	 * "1 {subject} weighs", or null when no weight is needed (the same dimension, or count and volume).
	 */
	export function weighsSubject(
		unit: string,
		buyAs: '' | 'count' | 'mass' | 'volume'
	): string | null {
		const recipe = recipeDimension(unit);
		const buy = buyAs || recipe;
		if (!recipe || !buy || recipe === buy || (recipe === 'mass') === (buy === 'mass')) return null;
		if (recipe !== 'mass') return UNITS[unit as UnitId].label;
		return buy === 'volume' ? 'cup' : 'each';
	}

	/** A line as the draft sends it. */
	export function toLineDraft(l: Line): RecipeLineDraft {
		if (l.kind === 'extra') {
			const { key, description, cost, per, stage } = l;
			return { key, kind: 'extra', description, cost, per, stage };
		}
		const buyAs = l.buyAs || recipeDimension(l.unit);
		const item =
			l.itemId === NEW
				? {
						itemId: '',
						newItem: {
							name: l.newName,
							...(buyAs ? { buyAs, grams: l.grams } : {})
						}
					}
				: { itemId: l.itemId };
		return {
			key: l.key,
			kind: 'ingredient',
			...item,
			amount: l.amount,
			unit: l.unit,
			stage: l.stage,
			container: l.container || null
		};
	}

	/** Server errors `<prefix>.<i>.<field>` onto the keys that were sent, in order. */
	export function errorsByKey(
		fields: Record<string, string> | undefined,
		prefix: string,
		keys: string[]
	): Record<string, Record<string, string>> {
		const out: Record<string, Record<string, string>> = {};
		const re = new RegExp(`^${prefix}\\.(\\d+)\\.(\\w+)$`);
		for (const [name, message] of Object.entries(fields ?? {})) {
			const m = re.exec(name);
			const key = m ? keys[Number(m[1])] : undefined;
			if (!m || key === undefined) continue;
			(out[key] ??= {})[m[2]] = message;
		}
		return out;
	}

	/**
	 * The unit a typed prefix means: an exact label first, so "g" is grams and not "gal", then the
	 * first label that starts with it. Case is ignored. Null when nothing matches.
	 */
	export function unitTypeahead(
		typed: string,
		units: { id: string; label: string }[]
	): string | null {
		const t = typed.toLowerCase();
		if (!t) return null;
		const exact = units.find((u) => u.label.toLowerCase() === t);
		return (exact ?? units.find((u) => u.label.toLowerCase().startsWith(t)))?.id ?? null;
	}

	export type ContainerOption = {
		value: string;
		label: string;
		number?: number;
		kind?: 'none' | 'new';
	};

	/** The container badge's choices: each container by number, then none, then a new one. */
	export function containerOptions(containers: { key: string; name: string }[]): ContainerOption[] {
		return [
			...containers.map((c, i) => {
				const name = c.name.trim();
				return { value: c.key, label: name ? `${i + 1}: ${name}` : `${i + 1}`, number: i + 1 };
			}),
			{ value: '', label: 'No container', kind: 'none' },
			{ value: NEW, label: 'New container...', kind: 'new' }
		];
	}

	export type StageOption = { value: string; label: string; number?: number; kind?: 'new' };

	/** The stage badge's choices: each stage as "<number> <name>", then a new one. */
	export function stageOptions(
		stages: { key: string; name: string }[],
		numbers: ReadonlyMap<string, number>
	): StageOption[] {
		return [
			...stages.map((s, i) => {
				const number = numbers.get(s.key) ?? i + 1;
				return { value: s.key, label: `${number} ${s.name.trim() || 'Unnamed'}`, number };
			}),
			{ value: NEW, label: 'New stage...', kind: 'new' }
		];
	}

	/** Whether a stage still has something in it, so it can't be removed. Blank rows don't count. */
	export function stageInUse(
		key: string,
		lines: (Line | RecipeLineDraft)[],
		steps: { stage: string; text: string }[]
	): boolean {
		const filled = (l: Line | RecipeLineDraft) => {
			if (l.kind === 'extra') return !!(l.description.trim() || l.cost.trim());
			const named = 'newName' in l ? l.newName : (l.newItem?.name ?? '');
			return !!(l.itemId || named.trim() || l.amount.trim());
		};
		return (
			lines.some((l) => l.stage === key && filled(l)) ||
			steps.some((s) => s.stage === key && s.text.trim() !== '')
		);
	}
</script>

<script lang="ts">
	import '../../../lib/recipe-card.css';
	import { enhance } from '../../../lib/backend/enhance';
	import { onMount, tick } from 'svelte';
	import {
		costRecipe,
		qtyBaseOf,
		recipeWarnings,
		type CostLine,
		type WarningLine
	} from '../../../lib/recipe-cost';
	import { parseAmount } from '../../../lib/amount';
	import { formatMoney, parseMoney } from '../../../lib/money';
	import { formatQty } from '../../../lib/units';
	import { ParentDraw, variantLive } from '../../../lib/variants';
	import { gridKeys } from '../../../lib/grid-keys';
	import type { MatchOption } from '../../../lib/item-match';
	import {
		defaultOutputName,
		renumber,
		scaleStages,
		splitSteps,
		stageChipLabel,
		stageCount,
		type LinkPreview,
		type PreviewLine,
		type PreviewLink,
		type PreviewStage
	} from '../../../lib/recipe-stages';
	import ItemCombobox from '../../../lib/components/ItemCombobox.svelte';
	import ContainerBadge from '../../../lib/components/ContainerBadge.svelte';
	import StageBlock from '../../../lib/components/StageBlock.svelte';
	import StageBadge from '../../../lib/components/StageBadge.svelte';
	import StageSettings from '../../../lib/components/StageSettings.svelte';
	import { shortWarningTag } from '../../../lib/recipe-tags';
	import RecipeSidePanel from '../../../lib/components/RecipeSidePanel.svelte';
	import ViewSwitch from '../../../lib/components/ViewSwitch.svelte';
	import { platform } from '../../../lib/impl/platform';
	import {
		legacyViewPref,
		VIEW_COOKIE,
		writeViewPref,
		type ViewPref
	} from '../../../lib/view-pref';

	type Props = {
		items: EditorItem[];
		allUnits: { id: UnitId; label: string }[];
		/** Made items from other recipes, by item id: those recipes up to the stored stage. */
		links: Record<string, LinkPreview>;
		currency: string;
		/** The categories to choose from; an archived current one is labelled. */
		categories: { id: string; label: string }[];
		/** The remembered ingredient view, from the cookie, so the server draws it. */
		view: ViewPref;
		/** The page's heading, for screen readers: the card's own title is the Name field. */
		heading: string;
		/** The draft to start from: one echoed back after a refused save, or the saved recipe. */
		start: RecipeDraft | null;
		/** Field errors from the last refused save. */
		fields: Record<string, string> | undefined;
		submitLabel: string;
		cancelHref: string;
	};

	let {
		items,
		allUnits,
		links,
		currency,
		categories,
		view: initialView,
		heading,
		start,
		fields,
		submitLabel,
		cancelHref
	}: Props = $props();

	// svelte-ignore state_referenced_locally
	const s = start;
	const startStages = s?.stages.length ? s.stages : newRecipeDraft().stages;
	// Deterministic, so the server render and hydration agree. Starts past any key in an echoed
	// draft; saved recipes' keys never start with "new-".
	let counter = Math.max(
		0,
		...[...(s?.lines ?? []), ...(s?.containers ?? []), ...(s?.steps ?? []), ...startStages].map(
			(x) => Number(/^new-[a-z](\d+)$/.exec(x.key)?.[1] ?? 0)
		)
	);
	const newKey = (p: string) => `new-${p}${++counter}`;

	/** A stage as edited. `kitSet`: the owner set Kit; until then it follows the containers. */
	type LocalStage = StageDraft & { kitSet: boolean };

	let name = $state(s?.name ?? '');
	let yieldCount = $state(s?.yieldCount ?? '');
	let notes = $state(s?.notes ?? '');
	let categoryId = $state(s?.categoryId ?? '');
	let newCategory = $state(s?.newCategory ?? '');
	// Making a new category swaps the select for a text box; an echoed draft may already be.
	let makingCategory = $state(!!s?.newCategory);
	const NEW_CATEGORY = '__new__';
	let stages = $state<LocalStage[]>(startStages.map((x) => ({ ...x, kitSet: !!s })));
	let containers = $state<{ key: string; name: string; stage: string }[]>(
		(s?.containers ?? []).map((c) => ({ ...c }))
	);
	const firstStage = () => stages[0].key;
	const lastStage = () => stages[stages.length - 1].key;
	const blankItemLine = (stage: string): ItemLine => ({
		key: newKey('n'),
		kind: 'ingredient',
		itemId: '',
		newName: '',
		buyAs: '',
		grams: '',
		amount: '',
		unit: 'g',
		container: '',
		stage
	});
	let lines = $state<Line[]>(s ? s.lines.map(fromDraft) : [blankItemLine(startStages[0].key)]);
	let steps = $state<{ key: string; stage: string; text: string }[]>(
		s?.steps.length
			? s.steps.map((x) => ({ ...x }))
			: [{ key: newKey('p'), stage: startStages[0].key, text: '' }]
	);
	// The keys of what was last sent, so the server's index-keyed errors land on their own row.
	let sentLines = $state<string[]>((s?.lines ?? []).map((l) => l.key));
	let sentContainers = $state<string[]>((s?.containers ?? []).map((c) => c.key));
	let sentStages = $state<string[]>((s?.stages ?? []).map((x) => x.key));
	let sentSteps = $state<string[]>((s?.steps ?? []).map((x) => x.key));
	let saving = $state(false);

	const lineErrors = $derived(errorsByKey(fields, 'lines', sentLines));
	const containerErrors = $derived(errorsByKey(fields, 'containers', sentContainers));
	const stageErrors = $derived(errorsByKey(fields, 'stages', sentStages));
	const stepErrors = $derived(errorsByKey(fields, 'steps', sentSteps));
	const err = (key: string, field: string) => lineErrors[key]?.[field];

	/** Kit is on by default for a storing stage with containers, except the finished one. */
	function kitOf(st: LocalStage, i: number): boolean {
		if (st.kitSet) return st.kit;
		return i < stages.length - 1 && containers.some((c) => c.stage === st.key);
	}

	const draft = $derived<RecipeDraft>({
		name,
		yieldCount,
		notes,
		// An empty new-category box keeps the selected category rather than clearing it.
		categoryId: makingCategory && newCategory.trim() ? '' : categoryId,
		newCategory: makingCategory && newCategory.trim() ? newCategory : '',
		stages: stages.map((st, i) => ({
			key: st.key,
			name: st.name,
			stores: i === stages.length - 1 || st.stores,
			kit: kitOf(st, i),
			unit: st.unit,
			countLabel: st.countLabel,
			amountPerBatch: st.amountPerBatch,
			amountUnit: st.amountUnit,
			outputName: st.outputName
		})),
		containers: containers.map((c) => ({ key: c.key, name: c.name, stage: c.stage })),
		lines: lines.map(toLineDraft),
		steps: steps.map((x) => ({ key: x.key, stage: x.stage, text: x.text }))
	});
	const recipeJson = $derived(JSON.stringify(draft));

	const itemById = $derived(new Map(items.map((i) => [i.id, i])));
	const ingredientLines = $derived(lines.filter((l): l is ItemLine => l.kind === 'ingredient'));
	const extraLines = $derived(lines.filter((l): l is ExtraLine => l.kind === 'extra'));
	const ctrOptions = $derived(containerOptions(containers));

	// svelte-ignore state_referenced_locally
	let view = $state<ViewPref>(initialView);
	// Marks the form once its handlers are live, so tests can wait for hydration.
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		// A choice an older version kept in localStorage moves to the cookie, once.
		if (!platform.hasPref(VIEW_COOKIE)) {
			if (legacyViewPref() === 'grouped') {
				writeViewPref('grouped');
				view = 'grouped';
			}
			try {
				localStorage.removeItem('recipeEditorView');
			} catch {
				// Storage blocked: nothing to remove.
			}
		}
	});

	/** Rows are named by list position, so names and errors stay the same. */
	const ingredientNumber = $derived(new Map(ingredientLines.map((l, i) => [l.key, i + 1])));

	// ---- Linked recipes: a made item from another recipe brings that recipe's stages ----

	const linkOf = (l: ItemLine): LinkPreview | undefined =>
		l.itemId && l.itemId !== NEW ? links[l.itemId] : undefined;

	/** Batches of the linked recipe a row needs, or null while its amount can't be worked out. */
	function linkBatches(l: ItemLine): number | null {
		const item = itemById.get(l.itemId);
		const qty = parseAmount(l.amount) ?? NaN;
		if (!item || !linkOf(l) || !(qty > 0) || !Object.hasOwn(UNITS, l.unit)) return null;
		const base = qtyBaseOf(qty, l.unit as UnitId, item.units);
		const per = item.units.basePerBatch;
		return base !== null && per !== null && per > 0 ? base / per : null;
	}

	/** Rows whose linked recipe shows its own stages (its amount can be worked out). */
	const expands = (l: ItemLine) => linkBatches(l) !== null;
	/**
	 * A chain: a linked recipe in the first stage, which the recipe starts from. Its stages come
	 * before this recipe's own and take numbers. A link in a later stage is an ingredient of that
	 * stage, shown inside it, and takes none.
	 */
	const isChain = (l: ItemLine) => expands(l) && l.stage === firstStage();

	/** Stage numbers in the order the recipe is made, as on the recipe card and in Make. */
	const stageNumbers = $derived.by(() => {
		let n = 0;
		for (const l of ingredientLines) if (isChain(l)) n += stageCount(linkOf(l)!.stages);
		return new Map(stages.map((st) => [st.key, ++n]));
	});
	const numberOf = (key: string) => stageNumbers.get(key) ?? 0;
	const stageOpts = $derived(stageOptions(stages, stageNumbers));
	/** A chain row shows the chain as its badge, as its chip does in the stage bar. */
	const chainName = (l: ItemLine) => (isChain(l) ? itemNameOf(l) : undefined);

	function itemNameOf(l: ItemLine): string {
		if (l.itemId === NEW) return l.newName.trim();
		return itemById.get(l.itemId)?.name ?? '';
	}

	const GROUP = {
		ingredient: undefined,
		packaging: 'Packaging',
		supply: 'Supplies',
		made: 'Made in-house'
	} as const;
	const toOption = (i: EditorItem): MatchOption => ({
		id: i.id,
		label: i.from ? `${i.name} · from ${i.from}` : i.name,
		name: i.from ? i.name : undefined,
		group: GROUP[i.kind],
		note: i.archived ? '(archived)' : undefined
	});
	/** The item cell's choices. Archived items show only on a row that already uses them. */
	function itemOptions(l: ItemLine): MatchOption[] {
		return items
			.filter(
				(i) => (i.kind === 'ingredient' || i.kind === 'made') && (!i.archived || i.id === l.itemId)
			)
			.map(toOption);
	}

	/** Convertible units first; the rest need a conversion. A new item can use any unit. */
	function unitGroups(l: ItemLine) {
		const item = itemById.get(l.itemId);
		if (!item) return { ok: allUnits, other: [] };
		const ok = item.unitOptions;
		return { ok, other: allUnits.filter((u) => !ok.some((o) => o.id === u.id)) };
	}

	async function focus(id: string, select = false) {
		await tick();
		const el = document.getElementById(id) as HTMLInputElement | null;
		el?.focus();
		if (select) el?.select();
	}

	// Rows whose unit the owner chose (or that came saved). Amount and unit come before the item
	// in the grid, so picking an item keeps a chosen unit the item can use without a conversion.
	const unitChosen = new Set<string>((s?.lines ?? []).map((l) => l.key));

	function setUnit(l: ItemLine, value: string) {
		l.unit = value;
		unitChosen.add(l.key);
	}

	let unitTyped = '';
	let unitTypedAt = 0;
	/** Typing in a closed unit select: "g" picks grams (a native select would cycle to "gal"). */
	function unitKeydown(l: ItemLine, e: KeyboardEvent & { currentTarget: HTMLSelectElement }) {
		if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1) return;
		if (e.key === ' ') return;
		if (e.timeStamp - unitTypedAt > 1000) unitTyped = '';
		unitTypedAt = e.timeStamp;
		const units = [...e.currentTarget.options].map((o) => ({ id: o.value, label: o.label }));
		let id = unitTypeahead(unitTyped + e.key, units);
		if (id) unitTyped += e.key;
		else {
			unitTyped = e.key;
			id = unitTypeahead(e.key, units);
		}
		if (!id) return;
		e.preventDefault();
		setUnit(l, id);
	}

	/**
	 * Called after the item cell set `itemId`. A new item keeps the unit. A known item keeps the
	 * row's unit when it can use it without a conversion and the owner either chose that unit or
	 * has typed an amount (an amount typed against the default "g" means grams); otherwise the
	 * row takes the item's display unit.
	 */
	function pickItem(l: ItemLine, value: string) {
		const item = itemById.get(value);
		if (!item) return;
		const usable = item.unitOptions.some((u) => u.id === l.unit);
		const meant = unitChosen.has(l.key) || l.amount.trim() !== '';
		if (!usable || !meant) l.unit = item.displayUnit;
	}

	// ---- Stages ----

	/** The stage whose settings are open, by key. */
	let openStage = $state<string | null>(null);

	/** A new stage goes just before the finished one, which keeps what it stores. */
	function addStage(): string {
		const key = newKey('s');
		stages.splice(Math.max(0, stages.length - 1), 0, {
			key,
			name: 'New stage',
			stores: false,
			kit: false,
			unit: 'batch',
			countLabel: '',
			amountPerBatch: '',
			amountUnit: 'g',
			outputName: '',
			kitSet: false
		});
		openStage = key;
		return key;
	}

	function toggleStage(key: string) {
		openStage = openStage === key ? null : key;
	}

	function closeStage(refocus = true) {
		const key = openStage;
		openStage = null;
		if (key && refocus) focus(`stage-chip-${key}`);
	}

	function moveStage(i: number, by: -1 | 1) {
		const j = i + by;
		if (j < 0 || j >= stages.length) return;
		const [st] = stages.splice(i, 1);
		stages.splice(j, 0, st);
	}

	/** Removes an empty stage; its blank rows and its containers go to the stage beside it. */
	function removeStage(i: number): string | null {
		const key = stages[i].key;
		if (stageInUse(key, lines, steps)) return 'Move its lines to another stage first';
		const to = (stages[i - 1] ?? stages[i + 1]).key;
		for (const l of lines) if (l.stage === key) l.stage = to;
		for (const x of steps) if (x.stage === key) x.stage = to;
		for (const c of containers) if (c.stage === key) c.stage = to;
		stages.splice(i, 1);
		openStage = null;
		focus('add-stage');
		return null;
	}

	/**
	 * A row's stage badge. "New stage..." makes one and opens its settings. A row in a container
	 * moves the whole container, so its rows stay together.
	 */
	function pickStage(l: Line, value: string) {
		const key = value === NEW ? addStage() : value;
		const c = l.kind === 'ingredient' && containers.find((x) => x.key === l.container);
		if (!c) {
			l.stage = key;
			return;
		}
		c.stage = key;
		for (const o of ingredientLines) if (o.container === c.key) o.stage = key;
	}

	// ---- Containers ----

	function addContainer(stage = firstStage()): string {
		const key = newKey('c');
		containers.push({ key, name: String(containers.length + 1), stage });
		focus(`container-${key}`, true);
		return key;
	}

	// The row whose badge made each container, so Enter in its name can go back to that badge.
	const containerOrigin = new Map<string, string>();

	/** Choosing a container also puts the row in the container's stage. */
	function pickContainer(l: ItemLine, value: string) {
		if (value === NEW) {
			const key = addContainer(l.stage);
			containerOrigin.set(key, l.key);
			l.container = key;
			return;
		}
		l.container = value;
		const c = containers.find((x) => x.key === value);
		if (c) l.stage = c.stage;
	}

	function removeContainer(i: number) {
		const key = containers[i].key;
		for (const l of lines) if (l.kind === 'ingredient' && l.container === key) l.container = '';
		containers.splice(i, 1);
		const next = containers[i] ?? containers[i - 1];
		focus(next ? `container-${next.key}` : 'add-container');
	}

	const rowOf = (lineKey: string) =>
		document.getElementById(`line-${lineKey}-amount`)?.closest<HTMLElement>('[data-grid-row]');

	/**
	 * Enter in a container's name: back to the badge of the row that made it, else the badge of
	 * the first row in that container, else the add ingredient button.
	 */
	function leaveContainerName(key: string) {
		const origin = containerOrigin.get(key);
		const first = ingredientLines.find((l) => l.container === key);
		const row =
			(origin && lines.some((l) => l.key === origin) ? rowOf(origin) : null) ??
			(first ? rowOf(first.key) : null);
		const badge = row?.querySelector<HTMLSelectElement>('.ctr select');
		if (badge) return badge.focus();
		document.getElementById('add-ingredient')?.focus();
	}

	const bareEnter = (e: KeyboardEvent) =>
		e.key === 'Enter' &&
		!(e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) &&
		!e.isComposing &&
		// keyCode 229: Safari reports IME keys this way without isComposing.
		e.keyCode !== 229;

	/** The next visible value field after `el`, in page order. */
	function focusNextField(form: HTMLFormElement, el: HTMLElement) {
		const fieldEls = [
			...form.querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea')
		].filter(
			// A row's stage badge is skipped: Enter lands on its amount, the first thing to type.
			// So is the optional category, which is reached by Tab or a tap.
			(f) =>
				!(f as HTMLInputElement).disabled &&
				f.getClientRects().length > 0 &&
				!f.closest('.sg') &&
				(f === el || !f.closest('.catseg'))
		);
		fieldEls[fieldEls.indexOf(el) + 1]?.focus();
	}

	/**
	 * Form keys. Cmd/Ctrl+Enter anywhere saves (through requestSubmit, so enhance runs). A bare
	 * Enter in a field outside the grid rows (name, yield, a container name) moves on instead of
	 * submitting the recipe, and in the stage settings it closes them; rows handle their own
	 * Enter (gridKeys, and the step boxes).
	 */
	function formKeydown(e: KeyboardEvent & { currentTarget: HTMLFormElement }) {
		const form = e.currentTarget;
		const target = e.target as HTMLElement;
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && e.keyCode !== 229) {
			e.preventDefault();
			if (saving) return;
			// Blur first so a cell that resolves on blur (the item cell) settles what was typed.
			target.blur?.();
			form.requestSubmit();
			if (target.isConnected) target.focus();
			return;
		}
		if (!bareEnter(e) || e.defaultPrevented || !(target instanceof HTMLInputElement)) return;
		if (target.closest('[data-grid-row]')) return;
		e.preventDefault();
		if (target.closest('[role="dialog"]')) return closeStage(true);
		const key = target.dataset.container;
		if (key) leaveContainerName(key);
		else focusNextField(form, target);
	}

	const firstCell = (l: Line) => `line-${l.key}-${l.kind === 'extra' ? 'description' : 'amount'}`;

	/** A new row takes the stage of the row above it. */
	function pushLine(kind: Line['kind']): Line {
		const above = (kind === 'extra' ? extraLines : ingredientLines).at(-1)?.stage;
		const l: Line =
			kind === 'extra'
				? {
						key: newKey('n'),
						kind: 'extra',
						description: '',
						cost: '',
						per: 'batch',
						stage: above ?? lastStage()
					}
				: blankItemLine(above ?? firstStage());
		lines.push(l);
		return l;
	}

	function addLine(kind: Line['kind']) {
		focus(firstCell(pushLine(kind)));
	}

	function removeLine(key: string) {
		const i = lines.findIndex((l) => l.key === key);
		if (i >= 0) lines.splice(i, 1);
	}

	/**
	 * The remove button: focus moves to the row that took its place, else the one above, else
	 * the section's add button.
	 */
	function removeRow(section: Line[], n: number, addId: string) {
		const key = section[n]?.key;
		if (!key) return;
		const next = section[n + 1] ?? section[n - 1];
		removeLine(key);
		focus(next ? firstCell(next) : addId);
	}

	/** gridKeys handlers for one section; the action moves focus itself. */
	const keysFor = (kind: Line['kind'], section: () => Line[]) => ({
		onAddRow: () => void pushLine(kind),
		// Past the stage badge, to the amount or description.
		addCol: 1,
		onRemoveRow: (row: number) => {
			const key = section()[row]?.key;
			if (key) removeLine(key);
		}
	});

	// ---- Method: one box per step ----

	const stepId = (key: string) => `step-${key}`;

	/** A new step after `at` (default: the end), in the stage of the step above it. */
	function insertStep(at = steps.length - 1, text = ''): string {
		const key = newKey('p');
		steps.splice(at + 1, 0, { key, stage: steps[at]?.stage ?? firstStage(), text });
		return key;
	}

	function addStep() {
		focus(stepId(insertStep()));
	}

	function removeStep(i: number) {
		const next = steps[i + 1] ?? steps[i - 1];
		steps.splice(i, 1);
		focus(next ? stepId(next.key) : 'add-step');
	}

	async function focusStepEnd(key: string, at?: number) {
		await tick();
		const el = document.getElementById(stepId(key)) as HTMLTextAreaElement | null;
		if (!el) return;
		el.focus();
		const pos = at ?? el.value.length;
		el.setSelectionRange(pos, pos);
	}

	/**
	 * Enter in a step starts the next step, carrying what was after the cursor (Shift+Enter is
	 * a line break inside the step). Backspace in an empty step removes it.
	 */
	function stepKeydown(i: number, e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
		const el = e.currentTarget;
		const st = steps[i];
		if (bareEnter(e)) {
			e.preventDefault();
			const rest = st.text.slice(el.selectionEnd);
			st.text = st.text.slice(0, el.selectionStart).trimEnd();
			void focusStepEnd(insertStep(i, rest.trimStart()), 0);
			return;
		}
		if (e.key === 'Backspace' && st.text === '' && steps.length > 1 && !e.repeat) {
			e.preventDefault();
			const prev = steps[i - 1];
			steps.splice(i, 1);
			if (prev) void focusStepEnd(prev.key);
			else void focusStepEnd(steps[0].key, 0);
		}
	}

	/** Pasting several lines into a step makes one step per line, in the step's stage. */
	function stepPaste(i: number, e: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) {
		const parts = splitSteps(e.clipboardData?.getData('text/plain') ?? '');
		if (parts.length < 2) return;
		e.preventDefault();
		const el = e.currentTarget;
		const st = steps[i];
		const before = st.text.slice(0, el.selectionStart);
		const after = st.text.slice(el.selectionEnd);
		st.text = before + parts[0];
		let key = st.key;
		parts.slice(1).forEach((text, j) => {
			const last = j === parts.length - 2;
			key = insertStep(i + j, last ? text + after : text);
		});
		void focusStepEnd(key, steps.find((x) => x.key === key)!.text.length - after.length);
	}

	/** Steps keys for gridKeys: Enter on the last row's badge adds a step. */
	const stepKeys = {
		onAddRow: () => void insertStep(),
		addCol: 1,
		onRemoveRow: () => {}
	};

	// ---- Live costing and warnings, from the same math the server uses ----

	const money = (c: number) => formatMoney(Math.round(c), currency, 'en-US');
	const yieldNum = $derived(/^\s*\d+\s*$/.test(yieldCount) ? Number(yieldCount) : NaN);
	const yieldOk = $derived(yieldNum >= 1 && yieldNum <= 10000);

	type Live = {
		cost: CostLine;
		warn: WarningLine;
		name: string;
		missing: boolean;
		/** A variant line that takes none of its parent: another line of it already did. */
		sharedWith?: string;
	};

	/** Parents counted in whole ones, for sharing them between their variants' lines. */
	const countParents = $derived(
		new Set(items.flatMap((i) => (i.variantOf?.countParent ? [i.variantOf.parentId] : [])))
	);

	/**
	 * What an item line means for costing, or null while it is too incomplete to count. Variant
	 * lines take their parent from `draw`, shared across the recipe's lines in order.
	 */
	function liveOf(l: ItemLine, draw: ParentDraw): Live | null {
		const qty = parseAmount(l.amount) ?? NaN;
		if (!(Number.isFinite(qty) && qty > 0) || !Object.hasOwn(UNITS, l.unit)) return null;
		const unit = l.unit as UnitId;
		const per = 'batch';
		if (l.itemId === NEW) {
			const n = l.newName.trim();
			if (!n) return null;
			// A new item has no stock, no cost and no conversions yet.
			const units: ItemUnits = {
				dimension: UNITS[unit].dimension,
				gramsPerMl: null,
				gramsPerEach: null,
				basePerBatch: null
			};
			return {
				cost: { kind: l.kind, qtyBase: null, per, centsPerBase: 0, hasCost: false },
				warn: {
					kind: l.kind,
					itemId: `new:${n.toLowerCase()}`,
					itemName: n,
					qty,
					unit,
					per,
					units,
					onHandBase: 0
				},
				name: n,
				missing: true
			};
		}
		const item = itemById.get(l.itemId);
		if (!item) return null;
		if (item.variantOf) {
			const { cost, warn } = variantLive(item.name, item.variantOf, qty, unit, draw);
			return {
				cost,
				warn,
				name: item.name,
				missing: !cost.hasCost || cost.qtyBase === null,
				sharedWith: cost.qtyBase === 0 ? item.variantOf.parentName : undefined
			};
		}
		const qtyBase = qtyBaseOf(qty, unit, item.units);
		return {
			cost: {
				kind: l.kind,
				qtyBase,
				per,
				centsPerBase: item.centsPerBase,
				hasCost: item.hasCost
			},
			warn: {
				kind: l.kind,
				itemId: item.id,
				itemName: item.name,
				qty,
				unit,
				per,
				units: item.units,
				onHandBase: item.onHandBase,
				untracked: item.untracked
			},
			name: item.name,
			missing: !item.hasCost || qtyBase === null
		};
	}

	/** Typed money as cents, or null while it is blank or not money yet. */
	function moneyOrNull(text: string): number | null {
		try {
			return parseMoney(text);
		} catch {
			return null;
		}
	}
	const extraCents = (l: ExtraLine) => moneyOrNull(l.cost);

	const live = $derived.by(() => {
		const byKey = new Map<string, Live>();
		const costLines: CostLine[] = [];
		const draw = new ParentDraw((id) => countParents.has(id));
		for (const l of lines) {
			if (l.kind === 'extra') {
				const cents = extraCents(l);
				if (cents !== null) costLines.push({ kind: 'extra', cents, per: l.per });
				continue;
			}
			const v = liveOf(l, draw);
			if (!v) continue;
			byKey.set(l.key, v);
			costLines.push(v.cost);
		}
		const y = yieldOk ? yieldNum : 1;
		const all = [...byKey.values()];
		const warnings = recipeWarnings(
			all.map((v) => v.warn),
			y,
			1
		);
		const missing = [...new Set(all.filter((v) => v.missing).map((v) => v.name))];
		return { byKey, cost: costRecipe(costLines, y), warnings, missing, y };
	});

	/** The warnings to show under one line: its own conversion, or its item being short. */
	function lineWarnings(key: string): string[] {
		const v = live.byKey.get(key);
		if (!v) return [];
		const own = recipeWarnings([v.warn], live.y, 1).filter((w) => w.kind === 'conversion');
		const short = live.warnings.filter((w) => w.kind === 'short' && w.itemId === v.warn.itemId);
		// A variant's own warning starts with its name, a shortage with its parent's.
		return [...own, ...short].map((w) =>
			shortWarningTag(w, v.warn.variant?.name ?? v.warn.itemName)
		);
	}

	/** A row's cost cell: its share of the batch, "No cost yet", or "-" while incomplete. */
	function costText(key: string): string {
		const v = live.byKey.get(key);
		if (!v || v.cost.kind === 'extra') return '-';
		if (!v.cost.hasCost || v.cost.qtyBase === null) return 'No cost yet';
		if (v.sharedWith) return 'Shared';
		return money(costRecipe([v.cost], live.y).lineCents[0]);
	}

	const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
	const badgeFill = (n: number) => `var(--badge-${((n - 1) % 8) + 1})`;

	// ---- Grouped view: the recipe by stage, read-only, as the recipe card shows it ----

	function unitLabelOf(l: ItemLine): string {
		return Object.hasOwn(UNITS, l.unit) ? UNITS[l.unit as UnitId].label : l.unit;
	}

	/** What a stage stores, for its "Stores ->" line. */
	function outputOf(st: LocalStage, finished: boolean): PreviewStage['output'] {
		const outName =
			st.outputName.trim() ||
			defaultOutputName(name.trim() || 'This recipe', st.name.trim(), finished);
		if (st.unit === 'batch') return { name: outName, unitLabel: 'batch' };
		if (st.unit === 'count')
			return {
				name: outName,
				unitLabel: st.countLabel.trim() || 'item',
				note: yieldOk ? `(1 batch = ${yieldNum})` : undefined
			};
		const u = Object.hasOwn(UNITS, st.amountUnit) ? UNITS[st.amountUnit as UnitId].label : 'g';
		const per = parseAmount(st.amountPerBatch.trim());
		return {
			name: outName,
			unitLabel: u,
			note: per !== null && per > 0 ? `(1 batch = ${formatQty(per)} ${u})` : undefined
		};
	}

	const lineBlank = (l: ItemLine) => !itemNameOf(l) && !l.amount.trim();

	const grouped = $derived.by((): PreviewStage[] => {
		const built = stages.map((st, i): PreviewStage => {
			const finished = i === stages.length - 1;
			const stores = finished || st.stores;
			const loose: PreviewLine[] = [];
			const byCtr = new Map<string, PreviewLine[]>();
			const stageLinks: PreviewLink[] = [];
			for (const l of ingredientLines) {
				if (l.stage !== st.key || lineBlank(l)) continue;
				const shown = {
					itemName: itemNameOf(l) || '(no item yet)',
					qty: parseAmount(l.amount) ?? 0,
					amountText: l.amount.trim(),
					unitLabel: unitLabelOf(l)
				};
				const link = linkOf(l);
				const k = linkBatches(l);
				if (link && k !== null) {
					stageLinks.push({
						lineKey: l.key,
						...shown,
						recipeId: link.recipeId,
						recipeName: link.recipeName,
						batches: k,
						stages: scaleStages(link.stages, k)
					});
					continue;
				}
				const row = { key: l.key, ...shown, warning: null };
				if (l.container && containers.some((c) => c.key === l.container))
					byCtr.set(l.container, [...(byCtr.get(l.container) ?? []), row]);
				else loose.push(row);
			}
			return {
				number: 0,
				name: st.name.trim() || 'Unnamed',
				stores,
				finished,
				output: stores ? outputOf(st, finished) : null,
				containers: containers
					.map((c, n) => ({ c, n: n + 1 }))
					.filter(({ c }) => c.stage === st.key)
					.map(({ c, n }) => ({ number: n, name: c.name.trim(), lines: byCtr.get(c.key) ?? [] })),
				lines: loose,
				steps: steps
					.filter((x) => x.stage === st.key)
					.map((x) => x.text.trim())
					.filter(Boolean),
				links: stageLinks
			};
		});
		return renumber(built);
	});

	/** The header fields' errors, shown under the meta line. */
	const headErrors = $derived(
		(
			[
				['name', fields?.name],
				['yield', fields?.yieldCount],
				['category', fields?.category]
			] as const
		).filter((e): e is readonly ['name' | 'yield' | 'category', string] => !!e[1])
	);
	const headErr = (f: 'name' | 'yield' | 'category') =>
		headErrors.some((e) => e[0] === f) ? `err-${f}` : undefined;
	const errId = (key: string, field: string) => `err-${key}-${field}`;
	/** The ids of a row's errors for the given fields, for aria-describedby. */
	function describedBy(key: string, ...fields: string[]): string | undefined {
		return (
			fields
				.filter((f) => err(key, f))
				.map((f) => errId(key, f))
				.join(' ') || undefined
		);
	}
	/** Stage errors that aren't on a field the settings show: under the stage bar. */
	const stageAlerts = $derived(
		stages.flatMap((st) =>
			Object.entries(stageErrors[st.key] ?? {}).map(([field, message]) => ({
				id: `err-stage-${st.key}-${field}`,
				text: `Stage ${numberOf(st.key)}: ${message}`
			}))
		)
	);
</script>

<!-- The keydown handler is for Enter in the fields inside (see formKeydown), not the form. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
	method="post"
	class="editor recipe-page"
	data-hydrated={hydrated ? 'true' : undefined}
	onkeydown={formKeydown}
	use:enhance={({ formData }) => {
		saving = true;
		formData.set('recipeJson', recipeJson);
		// Errors are keyed by the index of what was sent.
		const keys = draft.lines.map((l) => l.key);
		const cKeys = draft.containers.map((c) => c.key);
		const sKeys = draft.stages.map((x) => x.key);
		const pKeys = draft.steps.map((x) => x.key);
		return async ({ update, result, formElement }) => {
			// Before the new errors arrive, so they never map onto the previous keys.
			if (result.type === 'failure') {
				sentLines = keys;
				sentContainers = cKeys;
				sentStages = sKeys;
				sentSteps = pKeys;
			}
			await update({ reset: false });
			saving = false;
			if (result.type === 'failure') {
				await tick();
				formElement.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center' });
			}
		};
	}}
>
	<!-- Before the page is live, Enter in a field would post the recipe as the server drew it:
	     a disabled first submit button makes Enter do nothing until then. -->
	{#if !hydrated}<button type="submit" class="sr-only" disabled tabindex="-1">Save</button>{/if}
	<input type="hidden" name="recipeJson" value={recipeJson} />
	<h1 class="sr-only">{heading}</h1>

	{#snippet removeIcon()}
		<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
			<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.75" fill="none" />
		</svg>
	{/snippet}

	{#snippet rowErrors(key: string)}
		{#if lineErrors[key]}
			<div class="row-errors">
				{#each Object.entries(lineErrors[key]) as [field, message] (field)}
					<p role="alert" id={errId(key, field)}>{message}</p>
				{/each}
			</div>
		{/if}
	{/snippet}

	{#snippet buyRow(l: ItemLine)}
		{#if l.itemId === NEW && l.newName.trim()}
			{@const buy = l.buyAs || recipeDimension(l.unit)}
			{@const subject = weighsSubject(l.unit, l.buyAs)}
			{@const name = l.newName.trim()}
			<div class="buy-row">
				<span class="buy-q" id="buy-{l.key}">How do you buy {name}?</span>
				<span class="buy-seg" role="group" aria-labelledby="buy-{l.key}">
					{#each [['count', 'Each'], ['mass', 'By weight (g)'], ['volume', 'By volume (ml)']] as [v, text] (v)}
						<button
							type="button"
							aria-pressed={buy === v}
							onclick={() => {
								// A weight typed for the old choice would weigh the wrong thing.
								if (l.buyAs !== v) l.grams = '';
								l.buyAs = v as 'count' | 'mass' | 'volume';
							}}
						>
							{text}
						</button>
					{/each}
				</span>
				{#if subject}
					<label class="buy-grams">
						<span>1 {subject} weighs</span>
						<input
							id="line-{l.key}-grams"
							inputmode="decimal"
							autocomplete="off"
							aria-invalid={!!err(l.key, 'grams') || undefined}
							aria-describedby={describedBy(l.key, 'grams')}
							bind:value={l.grams}
						/>
						<span>g</span>
						<span class="dim">(optional; needed for costs)</span>
					</label>
				{/if}
			</div>
		{/if}
	{/snippet}

	{#snippet amountUnit(l: ItemLine)}
		{@const g = unitGroups(l)}
		<div class="c amt">
			<input
				id="line-{l.key}-amount"
				aria-label="Amount"
				placeholder="qty"
				autocomplete="off"
				data-grid-cell
				aria-invalid={!!err(l.key, 'amount') || undefined}
				aria-describedby={describedBy(l.key, 'amount')}
				bind:value={l.amount}
			/>
		</div>
		<div class="c unit">
			<select
				class="tl"
				aria-label="Unit"
				data-grid-cell
				aria-invalid={!!err(l.key, 'unit') || undefined}
				aria-describedby={describedBy(l.key, 'unit')}
				bind:value={() => l.unit, (v) => setUnit(l, v)}
				onkeydown={(e) => unitKeydown(l, e)}
			>
				{#each g.ok as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
				{#if g.other.length}
					<optgroup label="Needs a conversion">
						{#each g.other as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
					</optgroup>
				{/if}
			</select>
		</div>
	{/snippet}

	{#snippet itemCell(l: ItemLine)}
		{@const link = linkOf(l)}
		<div class="c item">
			{#if link && !chainName(l)}<span class="link-mark" aria-hidden="true">&#128279;</span>{/if}
			<span class="combo">
				<ItemCombobox
					id="line-{l.key}-item"
					options={itemOptions(l)}
					bind:value={l.itemId}
					bind:newName={l.newName}
					invalid={!!err(l.key, 'item')}
					describedBy={describedBy(l.key, 'item')}
					placeholder="ingredient"
					onpick={(v) => pickItem(l, v)}
				/>
			</span>
			{#if link && isChain(l)}
				<span class="inside">
					({link.ingredientCount}
					{link.ingredientCount === 1 ? 'ingredient' : 'ingredients'} inside)
				</span>
			{/if}
			{#each lineWarnings(l.key) as w, i (i)}<span class="rc-tag warning">{w}</span>{/each}
		</div>
	{/snippet}

	{#snippet stageCell(l: Line)}
		<div class="c sg">
			<StageBadge
				options={stageOpts}
				linked={l.kind === 'ingredient' ? chainName(l) : undefined}
				invalid={!!err(l.key, 'stage')}
				describedBy={describedBy(l.key, 'stage')}
				bind:value={() => l.stage, (v) => pickStage(l, v)}
			/>
		</div>
	{/snippet}

	{#snippet removeButton(label: string, section: Line[], n: number, addId: string)}
		<button
			type="button"
			class="rm"
			aria-label={label}
			onclick={() => removeRow(section, n, addId)}
		>
			{@render removeIcon()}<span class="rm-text">Remove</span>
		</button>
	{/snippet}

	<!-- The faint italic row that ends a section. Not a grid cell: Enter on the last real row
	     adds a row through gridKeys, and Tab or a click reaches this. -->
	{#snippet addRow(id: string, label: string, text: string, onclick: () => void)}
		<button type="button" {id} class="rc-addrow" aria-label={label} {onclick}>
			<span class="add-text">{text}</span>
		</button>
	{/snippet}

	{#snippet containerName(c: { key: string; name: string }, i: number)}
		<input
			id="container-{c.key}"
			class="ip ctr-name"
			data-container={c.key}
			aria-label="Container {i + 1} name"
			autocomplete="off"
			aria-invalid={!!containerErrors[c.key]?.name || undefined}
			aria-describedby={containerErrors[c.key]?.name ? `err-${c.key}-name` : undefined}
			bind:value={c.name}
		/>
		<button
			type="button"
			class="rm chip-rm"
			aria-label="Remove container {i + 1}"
			onclick={() => removeContainer(i)}
		>
			{@render removeIcon()}
		</button>
	{/snippet}

	<div class="recipe-card">
		{#if fields?.form}<p role="alert">{fields.form}</p>{/if}
		{#if fields?.stages}<p role="alert">{fields.stages}</p>{/if}
		<div class="rc-head">
			<div class="head-main">
				<input
					class="ip title"
					aria-label="Name"
					placeholder="Recipe name"
					autocomplete="off"
					required
					aria-invalid={!!fields?.name || undefined}
					aria-describedby={headErr('name')}
					bind:value={name}
				/>
				<div class="rc-meta meta">
					<span class="seg">
						Makes
						<input
							class="ip yield"
							aria-label="Makes how many (yield)"
							placeholder="#"
							size="3"
							inputmode="numeric"
							autocomplete="off"
							aria-invalid={!!fields?.yieldCount || undefined}
							aria-describedby={headErr('yield')}
							bind:value={yieldCount}
						/>
					</span>
					<span class="seg catseg">
						{#if makingCategory}
							<input
								class="ip catname"
								aria-label="New category name"
								placeholder="New category"
								maxlength="40"
								autocomplete="off"
								aria-invalid={!!fields?.category || undefined}
								aria-describedby={headErr('category')}
								bind:value={newCategory}
							/>
							<button
								type="button"
								class="textlink catcancel"
								onclick={() => {
									makingCategory = false;
									newCategory = '';
								}}
							>
								Cancel
							</button>
						{:else}
							<select
								class="ip catpick"
								aria-label="Category"
								aria-invalid={!!fields?.category || undefined}
								aria-describedby={headErr('category')}
								value={categoryId}
								onchange={(e) => {
									const v = e.currentTarget.value;
									if (v === NEW_CATEGORY) {
										makingCategory = true;
										e.currentTarget.value = categoryId;
									} else categoryId = v;
								}}
							>
								<option value="">No category</option>
								{#each categories as c (c.id)}
									<option value={c.id}>{c.label}</option>
								{/each}
								<option value={NEW_CATEGORY}>+ New category…</option>
							</select>
						{/if}
					</span>
				</div>
				{#each headErrors as [f, message] (f)}
					<p role="alert" class="head-error" id="err-{f}">{message}</p>
				{/each}
			</div>
			<ViewSwitch bind:view onchange={writeViewPref} />
		</div>

		{#if view === 'list'}
			<div class="stages">
				<div class="stagebar" role="group" aria-label="Stages">
					<span class="sb-label">Stages:</span>
					{#each stages as st, i (st.key)}
						{#each i === 0 ? ingredientLines.filter(isChain) : [] as l (l.key)}
							<span class="schip link">
								<span aria-hidden="true">&#128279;</span>
								{itemNameOf(l)}
							</span>
						{/each}
						<button
							type="button"
							id="stage-chip-{st.key}"
							class="schip"
							data-stage-chip
							style:--fill={badgeFill(numberOf(st.key))}
							aria-haspopup="dialog"
							aria-expanded={openStage === st.key}
							class:invalid={!!stageErrors[st.key]}
							aria-describedby={stageErrors[st.key]
								? stageAlerts
										.filter((a) => a.id.startsWith(`err-stage-${st.key}-`))
										.map((a) => a.id)
										.join(' ')
								: undefined}
							onclick={() => toggleStage(st.key)}
						>
							{stageChipLabel(
								numberOf(st.key),
								st.name,
								i === stages.length - 1 || st.stores,
								i === stages.length - 1
							)}
						</button>
					{/each}
					<button type="button" id="add-stage" class="sb-add" data-stage-chip onclick={addStage}>
						+ add stage
					</button>
				</div>
				{#key openStage}
					{#if openStage}
						{@const i = stages.findIndex((x) => x.key === openStage)}
						{#if i >= 0}
							<StageSettings
								bind:stage={stages[i]}
								number={numberOf(stages[i].key)}
								index={i}
								count={stages.length}
								kit={kitOf(stages[i], i)}
								defaultOutputName={defaultOutputName(
									name.trim() || 'This recipe',
									stages[i].name.trim(),
									i === stages.length - 1
								)}
								errors={stageErrors[stages[i].key]}
								onkit={(on) => {
									stages[i].kit = on;
									stages[i].kitSet = true;
								}}
								onmove={(by) => moveStage(i, by)}
								onremove={() => removeStage(i)}
								onclose={closeStage}
							/>
						{/if}
					{/if}
				{/key}
				{#each stageAlerts as a (a.id)}<p role="alert" id={a.id}>{a.text}</p>{/each}
			</div>

			<section class="ing" aria-labelledby="ingredients-h">
				<h2 class="rc-section-h" id="ingredients-h"><span>Ingredients</span></h2>
				<div class="rc-ctrs">
					<span class="ctrs-label">Containers:</span>
					{#each containers as c, i (c.key)}
						<span class="chip">
							<span class="rc-badge" style:--fill={badgeFill(i + 1)} aria-hidden="true">
								{i + 1}
							</span>
							{@render containerName(c, i)}
						</span>
					{/each}
					<button
						type="button"
						id="add-container"
						class="ctr-add"
						aria-label="Add container"
						onclick={() => addContainer()}
					>
						+ Add container
					</button>
				</div>
				{#each containers as c, i (c.key)}
					{#if containerErrors[c.key]?.name}
						<p role="alert" id="err-{c.key}-name">
							Container {i + 1}: {containerErrors[c.key].name}
						</p>
					{/if}
				{/each}

				<div class="grid" use:gridKeys={keysFor('ingredient', () => ingredientLines)}>
					{#each ingredientLines as l, n (l.key)}
						{@const num = ingredientNumber.get(l.key) ?? n + 1}
						<div class="row" role="group" aria-label="Ingredient {num}" data-grid-row>
							{@render stageCell(l)}
							{@render amountUnit(l)}
							{@render itemCell(l)}
							<div class="c ctr">
								<ContainerBadge
									options={ctrOptions}
									invalid={!!err(l.key, 'container')}
									describedBy={describedBy(l.key, 'container')}
									bind:value={() => l.container, (v) => pickContainer(l, v)}
								/>
							</div>
							<div class="c cost"><span class="sr-only">Cost: </span>{costText(l.key)}</div>
							{@render removeButton(
								`Remove ingredient ${num}`,
								ingredientLines,
								n,
								'add-ingredient'
							)}
							{@render buyRow(l)}
							{@render rowErrors(l.key)}
						</div>
					{/each}
				</div>
				{@render addRow(
					'add-ingredient',
					'Add ingredient',
					'+ add ingredient (or press Enter on the last row)',
					() => addLine('ingredient')
				)}
			</section>
		{:else}
			<section class="by-stage" aria-label="Recipe by stage">
				{#each grouped as st (st.number)}<StageBlock {st} own />{/each}
			</section>
		{/if}

		<section class="ext" aria-labelledby="extras-h">
			<h2 class="rc-section-h" id="extras-h"><span>Extras</span></h2>
			<div class="grid" use:gridKeys={keysFor('extra', () => extraLines)}>
				{#each extraLines as l, n (l.key)}
					<div class="row" role="group" aria-label="Extra {n + 1}" data-grid-row>
						{@render stageCell(l)}
						<div class="c desc">
							<input
								id="line-{l.key}-description"
								aria-label="Description"
								autocomplete="off"
								placeholder="Oven gas, electricity..."
								data-grid-cell
								aria-invalid={!!err(l.key, 'description') || undefined}
								aria-describedby={describedBy(l.key, 'description')}
								bind:value={l.description}
							/>
						</div>
						<div class="c per">
							<select class="tl" aria-label="Per" data-grid-cell bind:value={l.per}>
								<option value="batch">per batch</option>
								<option value="item">per item</option>
							</select>
						</div>
						<div class="c cost">
							<input
								aria-label="Cost"
								inputmode="decimal"
								autocomplete="off"
								placeholder="0.00"
								data-grid-cell
								aria-invalid={!!err(l.key, 'cost') || undefined}
								aria-describedby={describedBy(l.key, 'cost')}
								bind:value={l.cost}
							/>
						</div>
						{@render removeButton(`Remove extra ${n + 1}`, extraLines, n, 'add-extra')}
						{@render rowErrors(l.key)}
					</div>
				{/each}
			</div>
			{@render addRow('add-extra', 'Add extra', '+ add extra', () => addLine('extra'))}
		</section>

		{#if view === 'list'}
			<section class="method" aria-labelledby="method-h">
				<h2 class="rc-section-h" id="method-h"><span>Method</span></h2>
				<div class="grid" use:gridKeys={stepKeys}>
					{#each steps as st, i (st.key)}
						<div class="row" role="group" aria-label="Step {i + 1}" data-grid-row>
							<div class="c sg">
								<StageBadge
									options={stageOpts}
									invalid={!!stepErrors[st.key]?.stage}
									describedBy={stepErrors[st.key]?.stage ? `err-${st.key}-stage` : undefined}
									bind:value={() => st.stage, (v) => (st.stage = v === NEW ? addStage() : v)}
								/>
							</div>
							<div class="c step">
								<textarea
									id={stepId(st.key)}
									class="step-text"
									rows="1"
									aria-label="Step {i + 1}"
									placeholder={i === 0 ? 'First step (Enter starts the next one)' : 'Next step'}
									data-grid-cell
									bind:value={st.text}
									onkeydown={(e) => stepKeydown(i, e)}
									onpaste={(e) => stepPaste(i, e)}></textarea>
							</div>
							<button
								type="button"
								class="rm"
								aria-label="Remove step {i + 1}"
								onclick={() => removeStep(i)}
							>
								{@render removeIcon()}<span class="rm-text">Remove</span>
							</button>
							{#if stepErrors[st.key]?.stage}
								<div class="row-errors">
									<p role="alert" id="err-{st.key}-stage">{stepErrors[st.key].stage}</p>
								</div>
							{/if}
						</div>
					{/each}
				</div>
				{@render addRow('add-step', 'Add step', '+ add step', addStep)}
			</section>
		{/if}

		<section aria-labelledby="notes-h">
			<h2 class="rc-section-h" id="notes-h"><span>Notes</span></h2>
			<textarea class="text" rows="3" aria-labelledby="notes-h" bind:value={notes}></textarea>
		</section>
	</div>

	<div class="side-col">
		<RecipeSidePanel
			live
			batch={money(live.cost.batchCents)}
			perItem={yieldOk ? money(live.cost.perItemCents) : '-'}
			costIncomplete={live.cost.missingCost
				? `Cost incomplete - ${listFormat.format(live.missing)} can't be costed yet`
				: null}
			warnings={live.warnings.map((w) => ({ message: w.message }))}
		/>
		<div class="submit">
			<button type="submit" disabled={saving}>{saving ? 'Saving...' : submitLabel}</button>
			<a class="textlink" href={cancelHref}>Cancel</a>
		</div>
	</div>
</form>

<style>
	/* ---- Fields that read as the card's text: no box until hovered (1px) or focused (2px) ---- */
	.ip {
		min-height: 0;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background-color: transparent;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		outline: 1px solid transparent;
		outline-offset: 2px;
	}
	.ip::placeholder {
		color: var(--text-dim);
	}
	.ip:hover {
		outline-color: var(--border);
	}
	.ip:focus {
		outline: 2px solid var(--accent);
	}
	.ip[aria-invalid='true']:not(:focus) {
		outline: 1px solid var(--warn);
	}

	/* Selects that read as text: a small caret only on hover or keyboard focus. */
	select.tl {
		appearance: none;
		-webkit-appearance: none;
		padding-right: 14px;
		border: 0;
		background-color: transparent;
		background-image: none;
		background-repeat: no-repeat;
		background-size: 4px 4px;
		background-position:
			right 8px center,
			right 4px center;
		color: inherit;
		font: inherit;
		cursor: pointer;
		text-overflow: ellipsis;
	}
	/* An explicit keyboard ring: the invalid outline below must never replace it. */
	select.tl:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	select.tl:hover,
	select.tl:focus-visible {
		background-image:
			linear-gradient(45deg, transparent 50%, currentColor 50%),
			linear-gradient(135deg, currentColor 50%, transparent 50%);
	}
	/* No hover on touch: the caret stays, so the field still reads as a choice. */
	@media (hover: none) {
		select.tl {
			background-image:
				linear-gradient(45deg, transparent 50%, currentColor 50%),
				linear-gradient(135deg, currentColor 50%, transparent 50%);
		}
	}
	select.tl option,
	select.tl optgroup {
		background: var(--bg);
		color: var(--text);
		font-family: system-ui, sans-serif;
	}

	/* ---- Card head: the title and the meta line, edited in place ---- */
	.head-main {
		flex: 1 1 16rem;
		min-width: 0;
	}
	.title {
		display: block;
		width: 100%;
		margin: 0 0 2px;
		padding: 0;
		font-size: 1.6rem;
		font-weight: 700;
		line-height: 1.2;
	}
	/* The meta line, "Makes 24"; the taller line leaves room for a focus outline. */
	.meta {
		line-height: 1.75;
	}
	.seg {
		display: inline-block;
		max-width: 100%;
		white-space: nowrap;
	}
	.catpick,
	.catname {
		min-height: 28px;
		max-width: 100%;
	}
	.catcancel {
		min-height: 28px;
		margin-left: 0.4rem;
	}
	.seg + .seg {
		margin-left: 1rem;
	}
	.ctr-name {
		width: 9ch;
		max-width: 100%;
		min-width: 0;
		min-height: 28px;
	}
	@supports (field-sizing: content) {
		.yield,
		.ctr-name {
			field-sizing: content;
		}
		/* Minimums at least as wide as the placeholders, so the first keystroke never shrinks a
		   field and moves the rest of the line: they only grow. */
		.yield {
			width: auto;
			min-width: 2ch;
			max-width: 9ch;
		}
		.ctr-name {
			width: auto;
			min-width: 4ch;
		}
	}
	.head-error {
		margin: 0 0 0.4rem;
		font-family: system-ui, sans-serif;
		font-size: 0.9rem;
	}

	/* ---- Containers strip ---- */
	.ctrs-label {
		color: var(--text-dim);
	}
	/* A container chip: inline-flex and gap come from .rc-ctrs > span / .rc-section-h > span. */
	.chip {
		max-width: 100%;
		min-width: 0;
	}
	/* A long name wraps or shrinks inside the chip; its remove control stays on the row. */
	.chip .ctr-name {
		flex: 1 1 auto;
	}
	.chip .chip-rm {
		flex-shrink: 0;
	}
	/* The same look and contrast as the stage bar's add button. */
	.ctr-add {
		min-height: 28px;
		padding: 2px 4px;
		background: transparent;
		color: var(--accent);
		font: inherit;
		font-weight: 600;
	}
	.ctr-add:hover,
	.ctr-add:focus-visible {
		color: var(--accent);
	}

	/* ---- The grid. Each section sets its own columns and areas ---- */
	.ing {
		--cols: 6.5rem 4rem 4.75rem minmax(0, 1fr) 2.25rem 4.75rem 2rem;
		--areas: 'sg amt unit item ctr cost rm' 'err err err err err err err';
		/* The add row's text lines up with the Item column, as in the mockup. */
		--add-col: 4 / -1;
		/* A size container, so the rows can switch to two lines when the section is middle-sized. */
		container: ing / inline-size;
	}
	.ext {
		--cols: 6.5rem minmax(0, 1fr) 6.5rem 6rem 2rem;
		--areas: 'sg desc per cost rm' 'err err err err err';
		--add-col: 2 / -1;
	}
	.method {
		--cols: 6.5rem minmax(0, 1fr) 2rem;
		--areas: 'sg step rm' 'err err err';
		--add-col: 2 / -1;
	}
	.row,
	.recipe-card .rc-addrow {
		display: grid;
		grid-template-columns: var(--cols);
		column-gap: 0.4rem;
		align-items: center;
	}
	.row {
		grid-template-areas: var(--areas);
	}
	.recipe-card .rc-addrow {
		padding-left: 0;
		padding-right: 0;
	}
	.add-text {
		grid-column: var(--add-col);
		padding: 0 0.4rem;
	}
	.row {
		padding: 1px 0;
		border-bottom: 1px dashed var(--border);
		font-size: 0.95rem;
	}
	.row:focus-within {
		background: var(--surface-alt);
	}
	.amt {
		grid-area: amt;
	}
	.unit {
		grid-area: unit;
	}
	.item {
		grid-area: item;
	}
	.ctr {
		grid-area: ctr;
	}
	.sg {
		grid-area: sg;
		display: flex;
		min-width: 0;
	}
	.step {
		grid-area: step;
	}
	.per {
		grid-area: per;
	}
	.cost {
		grid-area: cost;
	}
	.desc {
		grid-area: desc;
	}
	.c {
		min-width: 0;
	}
	/* Cells read as the row's text, with a faint box on hover and on the row being edited. */
	.c input,
	.c :global(input) {
		width: 100%;
		min-height: 32px;
		padding: 0.15rem 0.4rem;
		border-color: transparent;
		background-color: transparent;
		color: inherit;
	}
	.c select.tl {
		width: 100%;
		min-height: 32px;
		padding: 0.15rem 14px 0.15rem 0.4rem;
	}
	.row:hover .c input,
	.row:hover .c :global(input),
	.row:focus-within .c input,
	.row:focus-within .c :global(input) {
		border-color: var(--border);
	}
	.c input:focus,
	.c :global(input:focus) {
		border-color: var(--border);
		background-color: var(--bg);
	}
	.c [aria-invalid='true'],
	.c :global([aria-invalid='true']) {
		border-color: var(--warn);
	}
	.c select[aria-invalid='true']:not(:focus-visible) {
		outline: 1px solid var(--warn);
	}
	.amt input {
		text-align: right;
	}
	.unit select {
		color: var(--text-dim);
	}
	.per select {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.item {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.2rem 0.4rem;
	}
	.combo {
		flex: 1 1 9rem;
		min-width: 0;
	}
	.item .rc-tag {
		margin: 0;
		border: 0;
		line-height: 1.35;
	}
	.ctr {
		display: flex;
		justify-content: center;
	}
	.c.cost {
		text-align: right;
		color: var(--text-dim);
		font-family: system-ui, sans-serif;
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
	}
	.ext .c.cost input {
		text-align: right;
		color: var(--text);
	}
	.rm {
		grid-area: rm;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		min-height: 32px;
		padding: 0.2rem;
		background: transparent;
		color: var(--text-dim);
		opacity: 0;
	}
	.row:hover .rm,
	.row:focus-within .rm,
	.chip:hover .rm,
	.chip:focus-within .rm,
	.rm:focus-visible {
		opacity: 1;
	}
	.rm:hover {
		color: var(--warn);
	}
	.rm-text {
		display: none;
	}
	.chip-rm {
		width: 28px;
		min-height: 28px;
	}
	.buy-row {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.3rem 0.4rem 0.4rem;
		font-family: system-ui, sans-serif;
		font-size: 0.9rem;
	}
	.buy-seg {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 6px;
		overflow: hidden;
	}
	.buy-seg button {
		min-height: 32px;
		padding: 0 0.7rem;
		border: 0;
		background: var(--surface);
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.buy-seg button + button {
		border-left: 1px solid var(--border);
	}
	.buy-seg button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
	}
	.buy-grams {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.buy-grams input {
		width: 5rem;
		min-height: 32px;
	}
	.dim {
		opacity: 0.7;
	}
	.row-errors {
		grid-area: err;
		font-family: system-ui, sans-serif;
		font-size: 0.9rem;
	}
	.row-errors p {
		margin: 0.1rem 0 0.25rem;
	}
	[role='alert'] {
		margin: 0 0 0.75rem;
	}

	/* ---- Method and notes ---- */
	.text {
		display: block;
		width: 100%;
		max-width: 100%;
		background-color: transparent;
		color: inherit;
		font-size: 0.95rem;
	}
	.text:focus {
		background-color: var(--bg);
	}
	/* One box per step: reads as a line of the method until hovered or edited. */
	.step-text {
		display: block;
		width: 100%;
		min-height: 32px;
		padding: 0.25rem 0.4rem;
		border-color: transparent;
		background-color: transparent;
		color: inherit;
		font-size: 0.95rem;
		line-height: 1.45;
		resize: none;
	}
	@supports (field-sizing: content) {
		.step-text {
			field-sizing: content;
		}
	}
	.row:hover .step-text,
	.row:focus-within .step-text {
		border-color: var(--border);
	}
	.step-text:focus {
		background-color: var(--bg);
	}
	.method .row {
		align-items: start;
	}
	.method .sg {
		padding-top: 6px;
	}

	/* ---- The stage bar (mockup option B) and its chips ---- */
	.stages {
		position: relative;
	}
	.stagebar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin: 4px 0 8px;
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}
	.sb-label {
		color: var(--text-dim);
	}
	.schip {
		display: inline-flex;
		align-items: center;
		gap: 0.25em;
		max-width: 100%;
		min-height: 0;
		padding: 2px 7px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: color-mix(in srgb, var(--fill, var(--accent)) 16%, var(--bg));
		color: color-mix(in srgb, var(--fill, var(--accent)) 70%, var(--text));
		font-family: system-ui, sans-serif;
		font-size: 0.72rem;
		font-weight: 400;
		line-height: 1.35;
		overflow-wrap: anywhere;
		text-align: left;
	}
	button.schip {
		cursor: pointer;
	}
	button.schip:hover,
	button.schip[aria-expanded='true'] {
		border-color: currentColor;
	}
	.schip.invalid {
		box-shadow: 0 0 0 2px var(--warn);
	}
	/* A linked recipe's chain: dashed, as in the mockup. */
	.schip.link {
		border: 1px dashed var(--accent);
		background: var(--bg);
		color: var(--accent);
	}
	.sb-add {
		min-height: 0;
		padding: 2px 4px;
		background: transparent;
		color: var(--text-dim);
		font: inherit;
		font-weight: 400;
	}
	.sb-add:hover,
	.sb-add:focus-visible {
		color: var(--accent);
	}
	.stages [role='alert'] {
		margin: 0 0 0.4rem;
		font-family: system-ui, sans-serif;
		font-size: 0.9rem;
	}
	.link-mark {
		flex: none;
		color: var(--accent);
	}
	.inside {
		color: var(--text-dim);
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}

	/* ---- Side column: the live panel, then Save and Cancel (sticky from 1100px) ---- */
	.side-col {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-width: 0;
	}
	/* Narrow: Save and Cancel come straight after the card, before the panel. */
	.submit {
		order: -1;
		display: flex;
		align-items: center;
		gap: 1rem;
		font-family: system-ui, sans-serif;
	}
	.submit button {
		flex: 1;
		max-width: 20rem;
	}
	@media (min-width: 1100px) {
		.side-col {
			position: sticky;
			top: 1rem;
			max-height: calc(100dvh - 2rem);
			overflow-y: auto;
		}
		.submit {
			order: 0;
		}
	}

	/* Touch: every control keeps a 44px target and the remove buttons stay visible. */
	@media (pointer: coarse) {
		.ip,
		.c input,
		.c select.tl,
		.c :global(input),
		.ctr-add,
		.ctr-name,
		.schip,
		.sb-add,
		.step-text,
		.catpick,
		.catname,
		.catcancel,
		.rm {
			min-height: 44px;
		}
		.chip-rm {
			width: 44px;
		}
		.rm {
			min-width: 44px;
			opacity: 1;
		}
	}

	/*
	 * Middle widths (a tablet, or a desktop with the side panel stacked): the row's first line is
	 * Amount, Unit, Item and Remove. Stage, container and cost sit on a small second line under Unit.
	 * The cells keep their DOM order, so keyboard movement is unchanged. The min-width media query
	 * keeps the phone card rules below in charge on phones.
	 */
	@media (min-width: 640px) {
		@container ing (width < 46rem) {
			.row,
			.rc-addrow {
				/* Amt, Unit, then the Item; the extra tracks give the second line its own columns. */
				--cols: 4rem 4.75rem auto auto minmax(0, 1fr) 2rem;
				--add-col: 3 / -1;
			}
			.row {
				--areas: 'amt unit item item item rm' '. sg sg ctr cost cost' 'err err err err err err';
				row-gap: 0.1rem;
			}
			.row .sg,
			.row .ctr,
			.row .cost {
				font-size: 0.85em;
				color: var(--text-dim);
			}
			.row .sg {
				justify-self: start;
				max-width: 100%;
			}
			.row .ctr {
				justify-self: start;
			}
			.row .cost {
				justify-self: end;
			}
			.row .item {
				flex-wrap: wrap;
			}
		}
	}

	/* Phones: each row is a stacked card with the same cells in the same order. */
	@media (max-width: 639.98px) {
		.ing,
		.ext,
		.method {
			--cols: minmax(0, 1fr) minmax(0, 1fr);
			--add-col: 1 / -1;
		}
		.ing {
			--areas: 'sg sg' 'amt unit' 'item item' 'ctr cost' 'rm rm' 'err err';
		}
		.ext {
			--areas: 'sg sg' 'desc desc' 'per cost' 'rm rm' 'err err';
		}
		.method {
			--areas: 'sg sg' 'step step' 'rm rm' 'err err';
		}
		.step-text {
			border-color: var(--border);
		}
		.row {
			row-gap: 0.4rem;
			margin: 0 0 0.6rem;
			padding: 0.6rem;
			border: 1px solid var(--border);
			border-radius: 8px;
		}
		.c input,
		.c :global(input) {
			min-height: 44px;
			border-color: var(--border);
		}
		.c select.tl {
			min-height: 44px;
		}
		.amt input {
			text-align: left;
		}
		.ctr {
			justify-content: flex-start;
		}
		.ctr :global(.badge) {
			width: 44px;
			height: 44px;
		}
		.rm {
			width: 100%;
			min-height: 44px;
			opacity: 1;
			background: var(--accent-soft);
			color: var(--text);
		}
		.chip .rm {
			width: 44px;
			background: transparent;
			color: var(--text-dim);
		}
		.rm-text {
			display: inline;
		}
	}
</style>
