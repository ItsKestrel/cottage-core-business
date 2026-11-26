<script lang="ts" module>
	import {
		newRecipeDraft,
		type RecipeDraft,
		type RecipeLineDraft
	} from '../../../lib/recipe-draft';
	import type { ItemUnits, UnitId } from '../../../lib/units';
	// One definition of "add a new one", shared by the item cell, the badge and the product select.
	import { NEW } from '../../../lib/components/ItemCombobox.svelte';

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
		archived: boolean;
	};

	export type ItemLine = {
		key: string;
		kind: 'ingredient' | 'packaging';
		/** '' (none yet), an item id, or NEW. */
		itemId: string;
		newName: string;
		amount: string;
		unit: string;
		/** '' = during baking, else a container key. Ingredients only. */
		container: string;
		per: 'batch' | 'item';
		/** The saved line's stage key; a new line goes in the last stage. */
		stage?: string;
	};
	export type ExtraLine = {
		key: string;
		kind: 'extra';
		description: string;
		cost: string;
		per: 'batch' | 'item';
		stage?: string;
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
			kind: d.kind,
			itemId: d.newItem ? NEW : d.itemId,
			newName: d.newItem?.name ?? '',
			amount: d.amount,
			unit: d.unit,
			container: d.container ?? '',
			per: 'batch',
			stage: d.stage
		};
	}

	/**
	 * A line as the draft sends it, in its own stage or else `stage`. Packaging lines are not
	 * saved on a recipe any more (they move to products), so they give null.
	 */
	export function toLineDraft(l: Line, stage: string): RecipeLineDraft | null {
		if (l.kind === 'extra') {
			const { key, description, cost, per } = l;
			return { key, kind: 'extra', description, cost, per, stage: l.stage ?? stage };
		}
		if (l.kind === 'packaging') return null;
		const item =
			l.itemId === NEW ? { itemId: '', newItem: { name: l.newName } } : { itemId: l.itemId };
		return {
			key: l.key,
			kind: 'ingredient',
			...item,
			amount: l.amount,
			unit: l.unit,
			stage: l.stage ?? stage,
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
		kind?: 'oven' | 'new';
	};

	/** The container badge's choices: each container by number, then during baking, then a new one. */
	export function containerOptions(containers: { key: string; name: string }[]): ContainerOption[] {
		return [
			...containers.map((c, i) => {
				const name = c.name.trim();
				return { value: c.key, label: name ? `${i + 1}: ${name}` : `${i + 1}`, number: i + 1 };
			}),
			{ value: '', label: 'During baking', kind: 'oven' },
			{ value: NEW, label: 'New container...', kind: 'new' }
		];
	}
</script>

<script lang="ts">
	import '../../../lib/recipe-card.css';
	import { enhance } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import {
		costRecipe,
		isLowMargin,
		marginOf,
		qtyBaseOf,
		recipeWarnings,
		type CostLine,
		type WarningLine
	} from '../../../lib/recipe-cost';
	import { parseAmount } from '../../../lib/amount';
	import { formatMoney, parseMoney } from '../../../lib/money';
	import { UNITS } from '../../../lib/units';
	import { gridKeys } from '../../../lib/grid-keys';
	import type { MatchOption } from '../../../lib/item-match';
	import ItemCombobox from '../../../lib/components/ItemCombobox.svelte';
	import ContainerBadge from '../../../lib/components/ContainerBadge.svelte';
	import { shortWarningTag } from '../../../lib/recipe-tags';
	import RecipeSidePanel from '../../../lib/components/RecipeSidePanel.svelte';
	import ViewSwitch from '../../../lib/components/ViewSwitch.svelte';
	import { readViewPref, writeViewPref, type ViewPref } from '../../../lib/view-pref';

	type Props = {
		items: EditorItem[];
		allUnits: { id: UnitId; label: string }[];
		products: { id: string; name: string; priceCents: number }[];
		currency: string;
		/** Below this margin percent the live margin is flagged "Low margin" (the settings' value). */
		marginWarningPercent: number;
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
		products,
		currency,
		marginWarningPercent,
		heading,
		start,
		fields,
		submitLabel,
		cancelHref
	}: Props = $props();

	// svelte-ignore state_referenced_locally
	const s = start;
	// Deterministic, so the server render and hydration agree. Starts past any key in an echoed
	// draft; saved recipes' keys never start with "new-".
	let counter = Math.max(
		0,
		...[...(s?.lines ?? []), ...(s?.containers ?? [])].map((x) =>
			Number(/^new-[a-z](\d+)$/.exec(x.key)?.[1] ?? 0)
		)
	);
	const newKey = (p: string) => `new-${p}${++counter}`;
	const blankItemLine = (kind: 'ingredient' | 'packaging'): ItemLine => ({
		key: newKey('n'),
		kind,
		itemId: '',
		newName: '',
		amount: '',
		unit: kind === 'ingredient' ? 'g' : 'each',
		container: '',
		per: 'batch'
	});

	let name = $state(s?.name ?? '');
	let yieldCount = $state(s?.yieldCount ?? '');
	// The product picker only previews a margin now: products link to recipes in a later task.
	let productId = $state('');
	let productName = $state('');
	let productNameTyped = $state(false);
	let productPrice = $state('');
	// Until the stage editor (next task), the method is one text box: its lines are the steps
	// of the last stage, and new lines and containers go in the last stage too.
	const stageList = s?.stages.length ? s.stages : newRecipeDraft().stages;
	const lastStage = stageList[stageList.length - 1].key;
	let method = $state((s?.steps ?? []).map((x) => x.text).join('\n'));
	let notes = $state(s?.notes ?? '');
	let containers = $state<{ key: string; name: string; stage?: string }[]>(
		(s?.containers ?? []).map((c) => ({ ...c }))
	);
	let lines = $state<Line[]>(s ? s.lines.map(fromDraft) : [blankItemLine('ingredient')]);
	// The keys of what was last sent, so the server's index-keyed errors land on their own line.
	let sentLines = $state<string[]>((s?.lines ?? []).map((l) => l.key));
	let sentContainers = $state<string[]>((s?.containers ?? []).map((c) => c.key));
	let saving = $state(false);

	const lineErrors = $derived(errorsByKey(fields, 'lines', sentLines));
	const containerErrors = $derived(errorsByKey(fields, 'containers', sentContainers));
	const err = (key: string, field: string) => lineErrors[key]?.[field];

	const draft = $derived<RecipeDraft>({
		name,
		yieldCount,
		notes,
		stages: stageList,
		containers: containers.map((c) => ({ key: c.key, name: c.name, stage: c.stage ?? lastStage })),
		lines: lines
			.map((l) => toLineDraft(l, lastStage))
			.filter((l): l is RecipeLineDraft => l !== null),
		steps: method.split(/\r?\n/).map((text, i) => ({ key: `step-${i}`, stage: lastStage, text }))
	});
	const recipeJson = $derived(JSON.stringify(draft));

	const itemById = $derived(new Map(items.map((i) => [i.id, i])));
	const ingredientLines = $derived(lines.filter((l): l is ItemLine => l.kind === 'ingredient'));
	const packagingLines = $derived(lines.filter((l): l is ItemLine => l.kind === 'packaging'));
	const extraLines = $derived(lines.filter((l): l is ExtraLine => l.kind === 'extra'));
	const ctrOptions = $derived(containerOptions(containers));

	// The server always draws List; a remembered Grouped is applied once the page is live.
	let view = $state<ViewPref>('list');
	let ingredientsEl: HTMLElement | undefined = $state();
	// Marks the form once its handlers are live, so tests can wait for hydration.
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		// Typing that began before the page was live stays put: switching would destroy the
		// focused row mid-word. List for this visit; the stored choice is left as it is.
		if (ingredientsEl?.contains(document.activeElement)) return;
		view = readViewPref();
	});

	/** Rows are named by list position in both views, so names and errors stay the same. */
	const ingredientNumber = $derived(new Map(ingredientLines.map((l, i) => [l.key, i + 1])));
	/** Grouped view: one group per container in number order, then during baking. */
	const groups = $derived.by(() => {
		const known = new Set(containers.map((c) => c.key));
		const by = new Map<string, ItemLine[]>([['', []]]);
		for (const c of containers) by.set(c.key, []);
		// A row naming a container that is gone shows under during baking, never nowhere.
		for (const l of ingredientLines) by.get(known.has(l.container) ? l.container : '')!.push(l);
		return by;
	});
	/** Grouped view's numbered preview of the method: its non-empty lines, trimmed. */
	const steps = $derived(
		method
			.split(/\r?\n/)
			.map((x) => x.trim())
			.filter(Boolean)
	);

	const GROUP = {
		ingredient: undefined,
		packaging: 'Packaging',
		supply: 'Supplies',
		made: 'Made in-house'
	} as const;
	const toOption = (i: EditorItem): MatchOption => ({
		id: i.id,
		label: i.name,
		group: GROUP[i.kind],
		note: i.archived ? '(archived)' : undefined
	});
	/** The item cell's choices. Archived items show only on a row that already uses them. */
	function itemOptions(l: ItemLine): MatchOption[] {
		const kinds = l.kind === 'ingredient' ? ['ingredient', 'made'] : ['packaging', 'supply'];
		return items
			.filter((i) => kinds.includes(i.kind) && (!i.archived || i.id === l.itemId))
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

	function addContainer(): string {
		const key = newKey('c');
		containers.push({ key, name: String(containers.length + 1) });
		focus(`container-${key}`, true);
		return key;
	}

	// The row whose badge made each container, so Enter in its name can go back to that badge.
	const containerOrigin = new Map<string, string>();

	async function pickContainer(l: ItemLine, value: string) {
		if (value === NEW) {
			const key = addContainer();
			containerOrigin.set(key, l.key);
			l.container = key;
		} else l.container = value;
		// In Grouped view the row moves to another group and its old element is destroyed, so
		// put focus back on its badge. "New container..." focuses the new name instead.
		if (view !== 'grouped' || value === NEW) return;
		await tick();
		document
			.getElementById(`line-${l.key}-amount`)
			?.closest('[data-grid-row]')
			?.querySelector<HTMLSelectElement>('.ctr select')
			?.focus();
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
	 * the first row in that container, else the add ingredient button that is on screen.
	 */
	function leaveContainerName(key: string) {
		const origin = containerOrigin.get(key);
		const first = ingredientLines.find((l) => l.container === key);
		const row =
			(origin && lines.some((l) => l.key === origin) ? rowOf(origin) : null) ??
			(first ? rowOf(first.key) : null);
		const badge = row?.querySelector<HTMLSelectElement>('.ctr select');
		if (badge) return badge.focus();
		const add =
			document.getElementById(view === 'grouped' ? groupAddId(key) : 'add-ingredient') ??
			document.getElementById('add-ingredient');
		add?.focus();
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
		].filter((f) => !(f as HTMLInputElement).disabled && f.getClientRects().length > 0);
		fieldEls[fieldEls.indexOf(el) + 1]?.focus();
	}

	/**
	 * Form keys. Cmd/Ctrl+Enter anywhere saves (through requestSubmit, so enhance runs). A bare
	 * Enter in a field outside the grid rows (name, yield, product, a container name) moves on
	 * instead of submitting the recipe; rows handle their own Enter (gridKeys).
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
		const key = target.dataset.container;
		if (key) leaveContainerName(key);
		else focusNextField(form, target);
	}

	function pickProduct(value: string) {
		productId = value;
		if (value === NEW && !productNameTyped) productName = name;
		if (value === NEW) focus('new-product-name', true);
	}

	function typedName() {
		if (productId === NEW && !productNameTyped) productName = name;
	}

	const firstCell = (l: Line) => `line-${l.key}-${l.kind === 'extra' ? 'description' : 'amount'}`;

	function pushLine(kind: Line['kind'], container = ''): Line {
		const l: Line =
			kind === 'extra'
				? { key: newKey('n'), kind: 'extra', description: '', cost: '', per: 'batch' }
				: { ...blankItemLine(kind), container: kind === 'ingredient' ? container : '' };
		lines.push(l);
		return l;
	}

	function addLine(kind: Line['kind'], container = '') {
		focus(firstCell(pushLine(kind, container)));
	}

	function removeLine(key: string) {
		const i = lines.findIndex((l) => l.key === key);
		if (i >= 0) lines.splice(i, 1);
	}

	/**
	 * The remove button: focus moves to the row that took its place, else the one above, else
	 * the section's (or group's) add button.
	 */
	function removeRow(section: Line[], n: number, addId: string) {
		const key = section[n]?.key;
		if (!key) return;
		const next = section[n + 1] ?? section[n - 1];
		removeLine(key);
		focus(next ? firstCell(next) : addId);
	}

	const groupAddId = (container: string) => `add-ingredient-${container || 'baking'}`;

	/**
	 * gridKeys handlers for one section, or one Grouped view group (whose new rows go in its
	 * container); the action moves focus itself.
	 */
	const keysFor = (kind: Line['kind'], section: () => Line[], container = '') => ({
		onAddRow: () => void pushLine(kind, container),
		onRemoveRow: (row: number) => {
			const key = section()[row]?.key;
			if (key) removeLine(key);
		}
	});

	// ---- Live costing and warnings, from the same math the server uses ----

	const money = (c: number) => formatMoney(Math.round(c), currency, 'en-US');
	const yieldNum = $derived(/^\s*\d+\s*$/.test(yieldCount) ? Number(yieldCount) : NaN);
	const yieldOk = $derived(yieldNum >= 1 && yieldNum <= 10000);

	type Live = {
		cost: CostLine;
		warn: WarningLine;
		name: string;
		missing: boolean;
	};

	/** What an item line means for costing, or null while it is too incomplete to count. */
	function liveOf(l: ItemLine): Live | null {
		const qty = parseAmount(l.amount) ?? NaN;
		if (!(Number.isFinite(qty) && qty > 0) || !Object.hasOwn(UNITS, l.unit)) return null;
		const unit = l.unit as UnitId;
		const per = l.kind === 'packaging' ? l.per : 'batch';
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
				onHandBase: item.onHandBase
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
		for (const l of lines) {
			if (l.kind === 'extra') {
				const cents = extraCents(l);
				if (cents !== null) costLines.push({ kind: 'extra', cents, per: l.per });
				continue;
			}
			const v = liveOf(l);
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
		return [...own, ...short].map((w) => shortWarningTag(w, v.warn.itemName));
	}

	/** A row's cost cell: its share of the batch, "No cost yet", or "-" while incomplete. */
	function costText(key: string): string {
		const v = live.byKey.get(key);
		if (!v || v.cost.kind === 'extra') return '-';
		if (!v.cost.hasCost || v.cost.qtyBase === null) return 'No cost yet';
		return money(costRecipe([v.cost], live.y).lineCents[0]);
	}

	const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });

	/** The margin on the chosen product's price; '-' until the price and the cost are known. */
	const liveMargin = $derived.by(() => {
		if (!productId) return null;
		// A half-typed price ("3.") is not money yet: no margin, rather than an error.
		const price =
			productId === NEW
				? moneyOrNull(productPrice)
				: (products.find((p) => p.id === productId)?.priceCents ?? null);
		if (price === null || live.cost.missingCost || !yieldOk)
			return { text: '-', percent: null, low: false };
		const m = marginOf(price, live.cost.perItemCents);
		const percent = m.marginPercent === null ? null : `${Math.round(m.marginPercent)}%`;
		return {
			text: money(m.marginCents),
			percent,
			low: isLowMargin(price, live.cost, marginWarningPercent)
		};
	});
	const badgeFill = (n: number) => `var(--badge-${((n - 1) % 8) + 1})`;
	/** The product select's text, as on the recipe card: "Chocolate chip cookie ($3.00)". */
	const productLabel = (p: { name: string; priceCents: number }) =>
		`${p.name} (${money(p.priceCents)})`;
	/** The header fields' errors, shown under the meta line. */
	const headErrors = $derived(
		(
			[
				['name', fields?.name],
				['yield', fields?.yieldCount],
				['product', fields?.product]
			] as const
		).filter((e): e is readonly ['name' | 'yield' | 'product', string] => !!e[1])
	);
	const headErr = (f: 'name' | 'yield' | 'product') =>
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
		// Errors are keyed by the index of what was sent, which leaves out packaging lines.
		const keys = draft.lines.map((l) => l.key);
		const cKeys = containers.map((c) => c.key);
		return async ({ update, result, formElement }) => {
			// Before the new errors arrive, so they never map onto the previous keys.
			if (result.type === 'failure') {
				sentLines = keys;
				sentContainers = cKeys;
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
		<div class="c item">
			<span class="combo">
				<ItemCombobox
					id="line-{l.key}-item"
					options={itemOptions(l)}
					bind:value={l.itemId}
					bind:newName={l.newName}
					invalid={!!err(l.key, 'item')}
					describedBy={describedBy(l.key, 'item')}
					placeholder={l.kind === 'ingredient' ? 'ingredient' : 'packaging'}
					onpick={(v) => pickItem(l, v)}
				/>
			</span>
			{#each lineWarnings(l.key) as w, i (i)}<span class="rc-tag warning">{w}</span>{/each}
		</div>
	{/snippet}

	{#snippet perCell(l: ItemLine | ExtraLine)}
		<div class="c per">
			<select class="tl" aria-label="Per" data-grid-cell bind:value={l.per}>
				<option value="batch">per batch</option>
				<option value="item">per item</option>
			</select>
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

	<!-- One ingredient row, the same in both views. `section` and `at` are the rows around it
	     on screen (for focus after removing); its name is its list position. -->
	{#snippet ingredientRow(l: ItemLine, section: Line[], at: number, addId: string)}
		{@const n = ingredientNumber.get(l.key) ?? at + 1}
		<div class="row" role="group" aria-label="Ingredient {n}" data-grid-row>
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
			{@render removeButton(`Remove ingredient ${n}`, section, at, addId)}
			{@render rowErrors(l.key)}
		</div>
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

	{#snippet containerError(c: { key: string }, i: number)}
		{#if containerErrors[c.key]?.name}
			<p role="alert" id="err-{c.key}-name">Container {i + 1}: {containerErrors[c.key].name}</p>
		{/if}
	{/snippet}

	{#snippet addContainerButton()}
		<button
			type="button"
			id="add-container"
			class="ctr-add"
			aria-label="Add container"
			onclick={addContainer}
		>
			+ add container
		</button>
	{/snippet}

	<div class="recipe-card">
		{#if fields?.form}<p role="alert">{fields.form}</p>{/if}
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
					oninput={typedName}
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
					<span class="seg product-seg">
						&middot; Product:
						<select
							class="ip tl product"
							aria-label="Makes product"
							aria-invalid={!!fields?.product || undefined}
							aria-describedby={headErr('product')}
							bind:value={() => productId, pickProduct}
						>
							<option value="">None</option>
							{#each products as p (p.id)}<option value={p.id}>{productLabel(p)}</option>{/each}
							<option value={NEW}>New product...</option>
						</select>
					</span>
					{#if productId === NEW}
						<span class="seg new-product">
							<input
								id="new-product-name"
								class="ip product-name"
								aria-label="Product name"
								placeholder="Product name"
								autocomplete="off"
								aria-invalid={!!fields?.product || undefined}
								aria-describedby={headErr('product')}
								bind:value={productName}
								oninput={() => (productNameTyped = true)}
							/>
							<span class="price">
								(<input
									class="ip price-input"
									aria-label="Price"
									inputmode="decimal"
									autocomplete="off"
									placeholder="0.00"
									aria-invalid={!!fields?.product || undefined}
									aria-describedby={headErr('product')}
									bind:value={productPrice}
								/>)
							</span>
						</span>
					{/if}
				</div>
				{#each headErrors as [f, message] (f)}
					<p role="alert" class="head-error" id="err-{f}">{message}</p>
				{/each}
			</div>
			<ViewSwitch bind:view onchange={writeViewPref} />
		</div>

		<section class="ing" aria-labelledby="ingredients-h" bind:this={ingredientsEl}>
			<h2 class="rc-section-h" id="ingredients-h"><span>Ingredients</span></h2>

			{#if view === 'list'}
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
					{@render addContainerButton()}
				</div>
				{#each containers as c, i (c.key)}{@render containerError(c, i)}{/each}

				<div class="grid" use:gridKeys={keysFor('ingredient', () => ingredientLines)}>
					{#each ingredientLines as l, n (l.key)}
						{@render ingredientRow(l, ingredientLines, n, 'add-ingredient')}
					{/each}
				</div>
				{@render addRow(
					'add-ingredient',
					'Add ingredient',
					'+ add ingredient (or press Enter on the last row)',
					() => addLine('ingredient')
				)}
			{:else}
				{@const baking = groups.get('') ?? []}
				<div class="grid grouped">
					{#each containers as c, i (c.key)}
						{@const label = ctrOptions[i].label}
						{@const rows = groups.get(c.key) ?? []}
						<div
							class="group"
							role="group"
							aria-label="Container {label}"
							use:gridKeys={keysFor('ingredient', () => groups.get(c.key) ?? [], c.key)}
						>
							<div class="rc-section-h group-head">
								<span class="chip">
									<span class="rc-badge" style:--fill={badgeFill(i + 1)} aria-hidden="true">
										{i + 1}
									</span>
									{@render containerName(c, i)}
								</span>
							</div>
							{@render containerError(c, i)}
							{#each rows as l, at (l.key)}
								{@render ingredientRow(l, rows, at, groupAddId(c.key))}
							{/each}
							{@render addRow(
								groupAddId(c.key),
								`Add ingredient to ${label}`,
								'+ add ingredient',
								() => addLine('ingredient', c.key)
							)}
						</div>
					{/each}
					<div class="rc-ctrs">{@render addContainerButton()}</div>
					<div
						class="group"
						role="group"
						aria-label="During baking"
						use:gridKeys={keysFor('ingredient', () => groups.get('') ?? [])}
					>
						<div class="rc-section-h group-head">
							<span>
								<span class="rc-badge dashed oven" aria-hidden="true">&#9832;</span>
								During baking
							</span>
						</div>
						{#each baking as l, at (l.key)}
							{@render ingredientRow(l, baking, at, groupAddId(''))}
						{/each}
						{@render addRow(
							groupAddId(''),
							'Add ingredient to During baking',
							'+ add ingredient',
							() => addLine('ingredient')
						)}
					</div>
				</div>
			{/if}
		</section>

		<section class="pkg" aria-labelledby="packaging-h">
			<h2 class="rc-section-h" id="packaging-h"><span>Packaging</span></h2>
			<div class="grid" use:gridKeys={keysFor('packaging', () => packagingLines)}>
				{#each packagingLines as l, n (l.key)}
					<div class="row" role="group" aria-label="Packaging {n + 1}" data-grid-row>
						{@render amountUnit(l)}
						{@render itemCell(l)}
						{@render perCell(l)}
						<div class="c cost"><span class="sr-only">Cost: </span>{costText(l.key)}</div>
						{@render removeButton(`Remove packaging ${n + 1}`, packagingLines, n, 'add-packaging')}
						{@render rowErrors(l.key)}
					</div>
				{/each}
			</div>
			{@render addRow('add-packaging', 'Add packaging', '+ add packaging', () =>
				addLine('packaging')
			)}
		</section>

		<section class="ext" aria-labelledby="extras-h">
			<h2 class="rc-section-h" id="extras-h"><span>Extras</span></h2>
			<div class="grid" use:gridKeys={keysFor('extra', () => extraLines)}>
				{#each extraLines as l, n (l.key)}
					<div class="row" role="group" aria-label="Extra {n + 1}" data-grid-row>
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
						{@render perCell(l)}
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

		<section aria-labelledby="method-h">
			<h2 class="rc-section-h" id="method-h"><span>Method</span></h2>
			{#if view === 'grouped' && steps.length}
				<ol class="rc-steps" aria-label="Method preview">
					{#each steps as step, i (i)}<li>{step}</li>{/each}
				</ol>
			{/if}
			<textarea
				class="text"
				rows="6"
				aria-labelledby="method-h"
				placeholder="One step per line"
				bind:value={method}></textarea>
		</section>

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
			margin={liveMargin}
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
	/* Reads as one line of text, "Makes 24 · Product: ...", wrapping between its parts; the
	   taller lines leave room for a focus outline on a wrapped line. */
	.meta {
		line-height: 1.75;
	}
	.seg {
		display: inline-block;
		max-width: 100%;
		white-space: nowrap;
	}
	/* A long product name: "· Product:" and the select may wrap apart, and the select is capped
	   at the line's width (its text clipped) so the page never scrolls sideways. */
	.product-seg {
		display: inline;
		white-space: normal;
	}
	.price {
		white-space: nowrap;
	}
	/* Fallback widths; field-sizing (where supported) sizes them to what is typed. */
	.yield {
		width: 4ch;
	}
	.product {
		display: inline-block;
		max-width: 100%;
		min-width: 0;
	}
	.product-name {
		width: 12ch;
		max-width: 100%;
		min-width: 0;
	}
	.price-input {
		width: 5ch;
	}
	.ctr-name {
		width: 9ch;
		max-width: 100%;
		min-width: 0;
		min-height: 28px;
	}
	@supports (field-sizing: content) {
		.yield,
		.product,
		.product-name,
		.price-input,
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
		.product-name {
			width: auto;
			min-width: 12ch;
		}
		.price-input {
			width: auto;
			min-width: 4ch;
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

	/* ---- Containers strip and the group headings ---- */
	.ctrs-label {
		color: var(--text-dim);
	}
	/* A container chip: inline-flex and gap come from .rc-ctrs > span / .rc-section-h > span. */
	.chip {
		max-width: 100%;
		min-width: 0;
	}
	.ctr-add {
		min-height: 28px;
		padding: 0 0.2em;
		background: transparent;
		color: var(--text-dim);
		font: inherit;
		font-weight: 400;
	}
	.ctr-add:hover,
	.ctr-add:focus-visible {
		color: var(--accent);
	}
	.group {
		margin: 0 0 0.25rem;
	}
	.group-head {
		margin: 12px 0 2px;
	}
	.grouped .rc-ctrs {
		margin: 8px 0 0;
	}

	/* ---- The grid. Each section sets its own columns and areas ---- */
	.ing {
		--cols: 4rem 4.75rem minmax(0, 1fr) 2.25rem 4.75rem 2rem;
		--areas: 'amt unit item ctr cost rm' 'err err err err err err';
		/* The add row's text lines up with the Item column, as in the mockup. */
		--add-col: 3 / -1;
	}
	.pkg {
		--cols: 4rem 4.75rem minmax(0, 1fr) 6.5rem 4.75rem 2rem;
		--areas: 'amt unit item per cost rm' 'err err err err err err';
		--add-col: 3 / -1;
	}
	.ext {
		--cols: minmax(0, 1fr) 6.5rem 6rem 2rem;
		--areas: 'desc per cost rm' 'err err err err';
		--add-col: 1 / -1;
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
	.rc-steps {
		margin-bottom: 0.5rem;
		color: var(--text-dim);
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

	/* Phones: each row is a stacked card with the same cells in the same order. */
	@media (max-width: 639.98px) {
		.ing,
		.pkg,
		.ext {
			--cols: minmax(0, 1fr) minmax(0, 1fr);
			--add-col: 1 / -1;
		}
		.ing {
			--areas: 'amt unit' 'item item' 'ctr cost' 'rm rm' 'err err';
		}
		.pkg {
			--areas: 'amt unit' 'item item' 'per cost' 'rm rm' 'err err';
		}
		.ext {
			--areas: 'desc desc' 'per cost' 'rm rm' 'err err';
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
