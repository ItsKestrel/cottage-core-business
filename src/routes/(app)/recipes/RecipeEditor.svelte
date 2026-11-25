<script lang="ts" module>
	import type { RecipeDraft, RecipeLineDraft } from '../../../lib/recipe-draft';
	import type { ItemUnits, UnitId } from '../../../lib/units';
	// One definition of "add a new one", shared by the item cell, the badge and the product select.
	import { NEW } from '../../../lib/components/ItemCombobox.svelte';

	export type EditorItem = {
		id: string;
		name: string;
		kind: 'ingredient' | 'packaging' | 'supply';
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
	};
	export type ExtraLine = {
		key: string;
		kind: 'extra';
		description: string;
		cost: string;
		per: 'batch' | 'item';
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
			container: d.kind === 'ingredient' ? (d.container ?? '') : '',
			per: d.kind === 'packaging' ? d.per : 'batch'
		};
	}

	export function toLineDraft(l: Line): RecipeLineDraft {
		if (l.kind === 'extra') {
			const { key, description, cost, per } = l;
			return { key, kind: 'extra', description, cost, per };
		}
		const item =
			l.itemId === NEW ? { itemId: '', newItem: { name: l.newName } } : { itemId: l.itemId };
		if (l.kind === 'packaging')
			return { key: l.key, kind: 'packaging', ...item, amount: l.amount, unit: l.unit, per: l.per };
		return {
			key: l.key,
			kind: 'ingredient',
			...item,
			amount: l.amount,
			unit: l.unit,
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
	import { enhance } from '$app/forms';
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
	import { UNITS } from '../../../lib/units';
	import { gridKeys } from '../../../lib/grid-keys';
	import type { MatchOption } from '../../../lib/item-match';
	import ItemCombobox from '../../../lib/components/ItemCombobox.svelte';
	import ContainerBadge from '../../../lib/components/ContainerBadge.svelte';
	import { readViewPref, writeViewPref, type ViewPref } from '../../../lib/view-pref';

	type Props = {
		items: EditorItem[];
		allUnits: { id: UnitId; label: string }[];
		products: { id: string; name: string; priceCents: number }[];
		currency: string;
		/** The draft to start from: one echoed back after a refused save, or the saved recipe. */
		start: RecipeDraft | null;
		/** Field errors from the last refused save. */
		fields: Record<string, string> | undefined;
		submitLabel: string;
		cancelHref: string;
	};

	let { items, allUnits, products, currency, start, fields, submitLabel, cancelHref }: Props =
		$props();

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
	let productId = $state(s?.newProduct ? NEW : (s?.productId ?? ''));
	let productName = $state(s?.newProduct?.name ?? '');
	let productNameTyped = $state(!!s?.newProduct?.name);
	let productPrice = $state(s?.newProduct?.price ?? '');
	let method = $state(s?.method ?? '');
	let notes = $state(s?.notes ?? '');
	let containers = $state<{ key: string; name: string }[]>(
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
		productId: productId === NEW ? '' : productId,
		...(productId === NEW ? { newProduct: { name: productName, price: productPrice } } : {}),
		method,
		notes,
		containers: containers.map((c) => ({ key: c.key, name: c.name })),
		lines: lines.map(toLineDraft)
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
	function setView(v: ViewPref) {
		view = v;
		writeViewPref(v);
	}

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

	const GROUP = { ingredient: undefined, packaging: 'Packaging', supply: 'Supplies' } as const;
	const toOption = (i: EditorItem): MatchOption => ({
		id: i.id,
		label: i.name,
		group: GROUP[i.kind],
		note: i.archived ? '(archived)' : undefined
	});
	/** The item cell's choices. Archived items show only on a row that already uses them. */
	function itemOptions(l: ItemLine): MatchOption[] {
		const kinds = l.kind === 'ingredient' ? ['ingredient'] : ['packaging', 'supply'];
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
				gramsPerEach: null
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

	function extraCents(l: ExtraLine): number | null {
		try {
			return parseMoney(l.cost);
		} catch {
			return null;
		}
	}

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
		return [...own, ...short].map((w) => w.message);
	}

	/** A row's cost cell: its share of the batch, "No cost yet", or "-" while incomplete. */
	function costText(key: string): string {
		const v = live.byKey.get(key);
		if (!v || v.cost.kind === 'extra') return '-';
		if (!v.cost.hasCost || v.cost.qtyBase === null) return 'No cost yet';
		return money(costRecipe([v.cost], live.y).lineCents[0]);
	}

	const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
	const badgeFill = (n: number) => `var(--badge-${((n - 1) % 8) + 1})`;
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
	class="editor"
	data-hydrated={hydrated ? 'true' : undefined}
	onkeydown={formKeydown}
	use:enhance={({ formData }) => {
		saving = true;
		formData.set('recipeJson', recipeJson);
		const keys = lines.map((l) => l.key);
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

	<div class="basics">
		{#if fields?.form}<p role="alert">{fields.form}</p>{/if}
		<label class="title">
			Name
			<input autocomplete="off" required bind:value={name} oninput={typedName} />
		</label>
		{#if fields?.name}<p role="alert">{fields.name}</p>{/if}

		<label>
			Makes how many (yield)
			<input inputmode="numeric" autocomplete="off" bind:value={yieldCount} />
		</label>
		{#if fields?.yieldCount}<p role="alert">{fields.yieldCount}</p>{/if}

		<label>
			Makes product
			<select bind:value={() => productId, pickProduct}>
				<option value="">None</option>
				{#each products as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
				<option value={NEW}>New product...</option>
			</select>
		</label>
		{#if productId === NEW}
			<div class="pair">
				<label>
					Product name
					<input
						id="new-product-name"
						autocomplete="off"
						bind:value={productName}
						oninput={() => (productNameTyped = true)}
					/>
				</label>
				<label>
					Price
					<input
						inputmode="decimal"
						autocomplete="off"
						placeholder="0.00"
						bind:value={productPrice}
					/>
				</label>
			</div>
		{/if}
		{#if fields?.product}<p role="alert">{fields.product}</p>{/if}
	</div>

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
				autocomplete="off"
				data-grid-cell
				aria-invalid={!!err(l.key, 'amount') || undefined}
				aria-describedby={describedBy(l.key, 'amount')}
				bind:value={l.amount}
			/>
		</div>
		<div class="c unit">
			<select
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
					onpick={(v) => pickItem(l, v)}
				/>
			</span>
			{#each lineWarnings(l.key) as w, i (i)}<span class="tag warning">{w}</span>{/each}
		</div>
	{/snippet}

	{#snippet perCell(l: ItemLine | ExtraLine)}
		<div class="c per">
			<select aria-label="Per" data-grid-cell bind:value={l.per}>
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
			<div class="c cost"><span class="vh">Cost: </span>{costText(l.key)}</div>
			{@render removeButton(`Remove ingredient ${n}`, section, at, addId)}
			{@render rowErrors(l.key)}
		</div>
	{/snippet}

	{#snippet ingredientCols()}
		<div class="cols" aria-hidden="true">
			<span class="amt">Amount</span><span class="unit">Unit</span><span class="item">Item</span>
			<span class="ctr">Container</span><span class="cost">Cost</span>
		</div>
	{/snippet}

	{#snippet containerName(c: { key: string; name: string }, i: number)}
		<input
			id="container-{c.key}"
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
		<button type="button" id="add-container" class="alt small" onclick={addContainer}>
			Add container
		</button>
	{/snippet}

	<section class="sheet ingredients" aria-labelledby="ingredients-h" bind:this={ingredientsEl}>
		<div class="section-head">
			<h2 id="ingredients-h">Ingredients</h2>
			<div class="views" role="group" aria-label="Ingredients view">
				<button type="button" aria-pressed={view === 'list'} onclick={() => setView('list')}>
					List
				</button>
				<button type="button" aria-pressed={view === 'grouped'} onclick={() => setView('grouped')}>
					Grouped
				</button>
			</div>
		</div>

		{#if view === 'list'}
			<div class="containers">
				<span class="containers-label">Containers:</span>
				{#each containers as c, i (c.key)}
					<span class="chip">
						<span class="dot" style:background={badgeFill(i + 1)} aria-hidden="true">{i + 1}</span>
						{@render containerName(c, i)}
					</span>
				{/each}
				{@render addContainerButton()}
			</div>
			{#each containers as c, i (c.key)}{@render containerError(c, i)}{/each}

			<div class="grid ing" use:gridKeys={keysFor('ingredient', () => ingredientLines)}>
				{@render ingredientCols()}
				{#each ingredientLines as l, n (l.key)}
					{@render ingredientRow(l, ingredientLines, n, 'add-ingredient')}
				{/each}
			</div>
			<button
				type="button"
				id="add-ingredient"
				class="alt add"
				onclick={() => addLine('ingredient')}
			>
				Add ingredient
			</button>
		{:else}
			{@const baking = groups.get('') ?? []}
			<div class="grid ing grouped">
				{@render ingredientCols()}
				{#each containers as c, i (c.key)}
					{@const label = ctrOptions[i].label}
					{@const rows = groups.get(c.key) ?? []}
					<div
						class="group"
						role="group"
						aria-label="Container {label}"
						use:gridKeys={keysFor('ingredient', () => groups.get(c.key) ?? [], c.key)}
					>
						<div class="chip group-head">
							<span class="dot" style:background={badgeFill(i + 1)} aria-hidden="true">
								{i + 1}
							</span>
							{@render containerName(c, i)}
						</div>
						{@render containerError(c, i)}
						{#each rows as l, at (l.key)}
							{@render ingredientRow(l, rows, at, groupAddId(c.key))}
						{/each}
						<button
							type="button"
							id={groupAddId(c.key)}
							class="alt add"
							onclick={() => addLine('ingredient', c.key)}
						>
							Add ingredient to {label}
						</button>
					</div>
				{/each}
				<div class="containers">{@render addContainerButton()}</div>
				<div
					class="group"
					role="group"
					aria-label="During baking"
					use:gridKeys={keysFor('ingredient', () => groups.get('') ?? [])}
				>
					<div class="group-head">
						<span class="dot oven" aria-hidden="true">&#9832;</span>
						<span class="group-name">During baking</span>
					</div>
					{#each baking as l, at (l.key)}
						{@render ingredientRow(l, baking, at, groupAddId(''))}
					{/each}
					<button
						type="button"
						id={groupAddId('')}
						class="alt add"
						onclick={() => addLine('ingredient')}
					>
						Add ingredient to During baking
					</button>
				</div>
			</div>
		{/if}
	</section>

	<div class="summary" role="status" aria-live="polite" aria-label="Recipe cost">
		<dl>
			<dt>Batch cost</dt>
			<dd>{money(live.cost.batchCents)}</dd>
			<dt>Cost per item</dt>
			<dd>{yieldOk ? money(live.cost.perItemCents) : '-'}</dd>
		</dl>
		{#if live.cost.missingCost}
			<p class="warning">
				Cost incomplete - {listFormat.format(live.missing)} can't be costed yet
			</p>
		{/if}
		{#if live.warnings.length}
			<ul class="warning">
				{#each live.warnings as w, i (i)}<li>{w.message}</li>{/each}
			</ul>
		{/if}
	</div>

	<section class="sheet packaging" aria-labelledby="packaging-h">
		<h2 id="packaging-h">Packaging</h2>
		<div class="grid pkg" use:gridKeys={keysFor('packaging', () => packagingLines)}>
			{#if packagingLines.length}
				<div class="cols" aria-hidden="true">
					<span class="amt">Amount</span><span class="unit">Unit</span><span class="item">
						Item
					</span>
					<span class="per">Per</span><span class="cost">Cost</span>
				</div>
			{/if}
			{#each packagingLines as l, n (l.key)}
				<div class="row" role="group" aria-label="Packaging {n + 1}" data-grid-row>
					{@render amountUnit(l)}
					{@render itemCell(l)}
					{@render perCell(l)}
					<div class="c cost"><span class="vh">Cost: </span>{costText(l.key)}</div>
					{@render removeButton(`Remove packaging ${n + 1}`, packagingLines, n, 'add-packaging')}
					{@render rowErrors(l.key)}
				</div>
			{/each}
		</div>
		<button type="button" id="add-packaging" class="alt add" onclick={() => addLine('packaging')}>
			Add packaging
		</button>
	</section>

	<section class="sheet extras" aria-labelledby="extras-h">
		<h2 id="extras-h">Extras</h2>
		<p class="hint">Fixed costs like oven gas or electricity.</p>
		<div class="grid ext" use:gridKeys={keysFor('extra', () => extraLines)}>
			{#if extraLines.length}
				<div class="cols" aria-hidden="true">
					<span class="desc">Description</span><span class="per">Per</span>
					<span class="cost">Cost</span>
				</div>
			{/if}
			{#each extraLines as l, n (l.key)}
				<div class="row" role="group" aria-label="Extra {n + 1}" data-grid-row>
					<div class="c desc">
						<input
							id="line-{l.key}-description"
							aria-label="Description"
							autocomplete="off"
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
		<button type="button" id="add-extra" class="alt add" onclick={() => addLine('extra')}>
			Add extra
		</button>
	</section>

	<label class="long">
		Method
		<textarea rows="6" bind:value={method}></textarea>
		<small>One step per line</small>
	</label>
	{#if view === 'grouped' && steps.length}
		<ol class="steps" aria-label="Method preview">
			{#each steps as step, i (i)}<li>{step}</li>{/each}
		</ol>
	{/if}

	<label class="long">
		Notes
		<textarea rows="3" bind:value={notes}></textarea>
	</label>

	<div class="submit">
		<button type="submit" disabled={saving}>{saving ? 'Saving...' : submitLabel}</button>
		<a class="textlink" href={cancelHref}>Cancel</a>
	</div>
</form>

<style>
	.editor {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		max-width: 56rem;
	}
	.editor > * {
		grid-column: 1;
		min-width: 0;
	}
	.basics {
		max-width: 32rem;
	}
	.basics input,
	.basics select,
	.long textarea {
		width: 100%;
		max-width: 100%;
	}
	.long {
		max-width: 40rem;
	}
	.title input {
		font-family: var(--font-recipe);
		font-size: 1.25rem;
	}
	h2 {
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
		margin: 1.25rem 0 0.5rem;
	}
	.hint,
	small {
		display: block;
		color: var(--text-dim);
		margin: 0 0 0.5rem;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.pair > * {
		min-width: 0;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	.add {
		width: 100%;
		margin-top: 0.5rem;
	}
	.vh {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* Section head: title and the List / Grouped switch. */
	.section-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 1.25rem 0 0.5rem;
	}
	.section-head h2 {
		margin: 0;
	}
	.views {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 6px;
		overflow: hidden;
	}
	.views button {
		min-height: 32px;
		padding: 0.2rem 0.8rem;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-weight: 500;
	}
	.views button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
	}

	/* Containers strip. */
	.containers {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		margin: 0 0 0.5rem;
		font-size: 0.9rem;
	}
	.containers-label {
		color: var(--text-dim);
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		max-width: 100%;
	}
	.dot {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: var(--badge-text);
		font-size: 0.75rem;
		font-weight: 700;
	}
	.chip input {
		width: 9rem;
		min-width: 0;
		min-height: 32px;
		padding: 0.2rem 0.4rem;
	}
	/* Grouped view: a heading per container, then during baking. */
	.group {
		margin: 0 0 0.75rem;
	}
	.group-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.6rem 0 0.3rem;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
	}
	.group-name {
		font-weight: 600;
	}
	.dot.oven {
		box-sizing: border-box;
		border: 1.5px dashed var(--text-dim);
		background: transparent;
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.grouped .containers {
		margin: 0 0 0.75rem;
	}
	.steps {
		max-width: 40rem;
		margin: 0 0 1rem;
		padding-left: 1.75rem;
		color: var(--text-dim);
	}
	.small {
		min-height: 32px;
		padding: 0.2rem 0.75rem;
		font-size: 0.9rem;
	}

	/* The grid. Each section sets its own columns and areas. */
	.grid {
		--cols: 4rem 4.75rem minmax(0, 1fr) 2.25rem 4.75rem 2rem;
		--areas: 'amt unit item ctr cost rm' 'err err err err err err';
	}
	/* The recipe's own serif: ingredient rows only, not packaging, extras or the chrome. */
	.ing .row {
		font-family: var(--font-recipe);
	}
	.grid.pkg {
		--cols: 4rem 4.75rem minmax(0, 1fr) 6.5rem 4.75rem 2rem;
		--areas: 'amt unit item per cost rm' 'err err err err err err';
	}
	.grid.ext {
		--cols: minmax(0, 1fr) 6.5rem 6rem 2rem;
		--areas: 'desc per cost rm' 'err err err err';
	}
	.cols,
	.row {
		display: grid;
		grid-template-columns: var(--cols);
		grid-template-areas: var(--areas);
		column-gap: 0.4rem;
		align-items: center;
	}
	.cols {
		padding: 0 0 0.2rem;
		border-bottom: 1px solid var(--border);
		color: var(--text-dim);
		font-family: system-ui, sans-serif;
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.cols .amt,
	.cols .cost {
		text-align: right;
	}
	.cols .ctr {
		display: flex;
		justify-content: center;
		white-space: nowrap;
	}
	.row {
		padding: 0.15rem 0;
		border-bottom: 1px dashed var(--border);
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
	.c input,
	.c select,
	.c :global(input) {
		width: 100%;
		min-height: 36px;
		padding: 0.2rem 0.4rem;
		border-color: transparent;
		background: transparent;
	}
	.c input:hover,
	.c select:hover,
	.c :global(input:hover),
	.c input:focus,
	.c select:focus,
	.c :global(input:focus) {
		border-color: var(--border);
		background: var(--bg);
	}
	.c [aria-invalid='true'],
	.c :global([aria-invalid='true']) {
		border-color: var(--warn);
	}
	.amt input {
		text-align: right;
	}
	.unit select {
		color: var(--text-dim);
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
	.tag.warning {
		margin: 0;
		padding: 0.05rem 0.4rem;
		border: 0;
		border-radius: 3px;
		background: var(--warn-soft);
		color: var(--warn);
		font-family: system-ui, sans-serif;
		font-size: 0.75rem;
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
	.chip .rm,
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

	/* Summary: below the ingredients; beside the form, sticky, from 1100px. Any narrower and the
	   220px column squeezes the Item column too thin to read item names. */
	.summary {
		margin: 1rem 0 0.25rem;
		padding: 0.75rem;
		background: var(--surface-alt);
		border-radius: 8px;
	}
	.summary dl {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.25rem 1rem;
		margin: 0;
	}
	.summary dt,
	.summary dd {
		margin: 0;
	}
	.summary dd {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.summary .warning {
		margin: 0.5rem 0 0;
	}
	.summary ul.warning {
		padding-left: 1.75rem;
	}
	@media (min-width: 1100px) {
		.editor {
			grid-template-columns: minmax(0, 1fr) 220px;
			column-gap: 1.5rem;
		}
		.summary {
			grid-column: 2;
			grid-row: 1 / span 20;
			align-self: start;
			position: sticky;
			top: 1rem;
			margin: 0;
		}
	}

	.submit {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-top: 0.5rem;
		max-width: 32rem;
	}
	.submit button {
		flex: 1;
	}

	/* Touch: every control keeps a 44px target and the remove buttons stay visible. */
	@media (pointer: coarse) {
		.c input,
		.c select,
		.c :global(input),
		.views button,
		.chip input,
		.small,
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
		.cols {
			display: none;
		}
		.grid,
		.grid.pkg,
		.grid.ext {
			--cols: minmax(0, 1fr) minmax(0, 1fr);
			--areas: 'amt unit' 'item item' 'ctr cost' 'rm rm' 'err err';
		}
		.grid.pkg {
			--areas: 'amt unit' 'item item' 'per cost' 'rm rm' 'err err';
		}
		.grid.ext {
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
		.c select,
		.c :global(input),
		.views button,
		.chip input,
		.small {
			min-height: 44px;
			border-color: var(--border);
			background: var(--bg);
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
		.chip {
			flex: 1 1 100%;
		}
		.chip input {
			flex: 1;
			width: auto;
		}
	}
</style>
