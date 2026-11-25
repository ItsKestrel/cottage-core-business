<script lang="ts" module>
	import type { RecipeDraft, RecipeLineDraft } from '../../../lib/recipe-draft';
	import type { ItemUnits, UnitId } from '../../../lib/units';

	/** Select value meaning "add a new one". */
	export const NEW = '__new';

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
</script>

<script lang="ts">
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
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
	const ingredients = $derived(items.filter((i) => i.kind === 'ingredient'));
	const packagingItems = $derived(items.filter((i) => i.kind === 'packaging'));
	const supplyItems = $derived(items.filter((i) => i.kind === 'supply'));
	const itemLabel = (i: EditorItem) => (i.archived ? `${i.name} (archived)` : i.name);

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

	function pickItem(l: ItemLine, value: string) {
		l.itemId = value;
		if (value === NEW) {
			focus(`line-${l.key}-name`);
			return;
		}
		const item = itemById.get(value);
		if (item) l.unit = item.displayUnit;
		if (value) focus(`line-${l.key}-amount`);
	}

	function addContainer(): string {
		const key = newKey('c');
		containers.push({ key, name: String(containers.length + 1) });
		focus(`container-${key}`, true);
		return key;
	}

	function pickContainer(l: ItemLine, value: string) {
		l.container = value === NEW ? addContainer() : value;
	}

	function removeContainer(i: number) {
		const key = containers[i].key;
		for (const l of lines) if (l.kind === 'ingredient' && l.container === key) l.container = '';
		containers.splice(i, 1);
	}

	function pickProduct(value: string) {
		productId = value;
		if (value === NEW && !productNameTyped) productName = name;
		if (value === NEW) focus('new-product-name', true);
	}

	function typedName() {
		if (productId === NEW && !productNameTyped) productName = name;
	}

	function addLine(kind: Line['kind']) {
		const l: Line =
			kind === 'extra'
				? { key: newKey('n'), kind: 'extra', description: '', cost: '', per: 'batch' }
				: blankItemLine(kind);
		lines.push(l);
		focus(`line-${l.key}-${kind === 'extra' ? 'description' : 'item'}`);
	}

	function removeLine(key: string) {
		const i = lines.findIndex((l) => l.key === key);
		if (i >= 0) lines.splice(i, 1);
	}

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

	const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
	const containerLabel = (i: number, c: { name: string }) =>
		`${i + 1}: ${c.name.trim() || 'Unnamed'}`;
</script>

<form
	method="post"
	class="editor"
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
	{#if fields?.form}<p role="alert">{fields.form}</p>{/if}

	<label>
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

	<section aria-labelledby="containers-h">
		<h2 id="containers-h">Prep containers</h2>
		<p class="hint">Ingredients you measure ahead go in numbered containers.</p>
		{#each containers as c, i (c.key)}
			<div class="container-row">
				<label>
					Container {i + 1} name
					<input id="container-{c.key}" autocomplete="off" bind:value={c.name} />
				</label>
				<button type="button" class="alt" onclick={() => removeContainer(i)}>Remove</button>
			</div>
			{#if containerErrors[c.key]?.name}<p role="alert">{containerErrors[c.key].name}</p>{/if}
		{/each}
		<button type="button" class="alt add" onclick={addContainer}>Add container</button>
	</section>

	{#snippet itemFields(l: ItemLine)}
		{@const g = unitGroups(l)}
		<label>
			Item
			<select id="line-{l.key}-item" bind:value={() => l.itemId, (v) => pickItem(l, v)}>
				<option value="" disabled>Choose an item</option>
				{#if l.kind === 'ingredient'}
					{#each ingredients as it (it.id)}<option value={it.id}>{itemLabel(it)}</option>{/each}
				{:else}
					{#if packagingItems.length}
						<optgroup label="Packaging">
							{#each packagingItems as it (it.id)}<option value={it.id}>
									{itemLabel(it)}
								</option>{/each}
						</optgroup>
					{/if}
					{#if supplyItems.length}
						<optgroup label="Supplies">
							{#each supplyItems as it (it.id)}<option value={it.id}>{itemLabel(it)}</option>{/each}
						</optgroup>
					{/if}
				{/if}
				<option value={NEW}>New item...</option>
			</select>
		</label>
		{#if l.itemId === NEW}
			<label>
				New item name
				<input id="line-{l.key}-name" autocomplete="off" bind:value={l.newName} />
			</label>
		{/if}
		{#if err(l.key, 'item')}<p role="alert">{err(l.key, 'item')}</p>{/if}
		<div class="pair">
			<label>
				Amount
				<input
					id="line-{l.key}-amount"
					inputmode="decimal"
					autocomplete="off"
					bind:value={l.amount}
				/>
				{#if err(l.key, 'amount')}<span role="alert">{err(l.key, 'amount')}</span>{/if}
			</label>
			<label>
				Unit
				<select bind:value={l.unit}>
					{#each g.ok as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
					{#if g.other.length}
						<optgroup label="Needs a conversion">
							{#each g.other as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
						</optgroup>
					{/if}
				</select>
				{#if err(l.key, 'unit')}<span role="alert">{err(l.key, 'unit')}</span>{/if}
			</label>
		</div>
	{/snippet}

	{#snippet warnings(key: string)}
		{#each lineWarnings(key) as w, i (i)}<p class="warning line-warning">{w}</p>{/each}
	{/snippet}

	<section aria-labelledby="ingredients-h">
		<h2 id="ingredients-h">Ingredients</h2>
		{#each lines as l, i (l.key)}
			{#if l.kind === 'ingredient'}
				<fieldset class="line">
					<legend>
						Ingredient {lines.slice(0, i + 1).filter((o) => o.kind === 'ingredient').length}
					</legend>
					{@render itemFields(l)}
					<label>
						Container
						<select bind:value={() => l.container, (v) => pickContainer(l, v)}>
							<option value="">During baking</option>
							{#each containers as c, ci (c.key)}<option value={c.key}>
									{containerLabel(ci, c)}
								</option>{/each}
							<option value={NEW}>New container...</option>
						</select>
					</label>
					{#if err(l.key, 'container')}<p role="alert">{err(l.key, 'container')}</p>{/if}
					{@render warnings(l.key)}
					<button type="button" class="alt" onclick={() => removeLine(l.key)}>Remove</button>
				</fieldset>
			{/if}
		{/each}
		<button type="button" class="alt add" onclick={() => addLine('ingredient')}>
			Add ingredient
		</button>
	</section>

	<section aria-labelledby="packaging-h">
		<h2 id="packaging-h">Packaging</h2>
		{#each lines as l, i (l.key)}
			{#if l.kind === 'packaging'}
				<fieldset class="line">
					<legend>
						Packaging {lines.slice(0, i + 1).filter((o) => o.kind === 'packaging').length}
					</legend>
					{@render itemFields(l)}
					<label>
						Per
						<select bind:value={l.per}>
							<option value="batch">per batch</option>
							<option value="item">per item</option>
						</select>
					</label>
					{@render warnings(l.key)}
					<button type="button" class="alt" onclick={() => removeLine(l.key)}>Remove</button>
				</fieldset>
			{/if}
		{/each}
		<button type="button" class="alt add" onclick={() => addLine('packaging')}>
			Add packaging
		</button>
	</section>

	<section aria-labelledby="extras-h">
		<h2 id="extras-h">Extras</h2>
		<p class="hint">Fixed costs like oven gas or electricity.</p>
		{#each lines as l, i (l.key)}
			{#if l.kind === 'extra'}
				<fieldset class="line">
					<legend>Extra {lines.slice(0, i + 1).filter((o) => o.kind === 'extra').length}</legend>
					<label>
						Description
						<input id="line-{l.key}-description" autocomplete="off" bind:value={l.description} />
					</label>
					{#if err(l.key, 'description')}<p role="alert">{err(l.key, 'description')}</p>{/if}
					<div class="pair">
						<label>
							Cost
							<input
								inputmode="decimal"
								autocomplete="off"
								placeholder="0.00"
								bind:value={l.cost}
							/>
							{#if err(l.key, 'cost')}<span role="alert">{err(l.key, 'cost')}</span>{/if}
						</label>
						<label>
							Per
							<select bind:value={l.per}>
								<option value="batch">per batch</option>
								<option value="item">per item</option>
							</select>
						</label>
					</div>
					<button type="button" class="alt" onclick={() => removeLine(l.key)}>Remove</button>
				</fieldset>
			{/if}
		{/each}
		<button type="button" class="alt add" onclick={() => addLine('extra')}>Add extra</button>
	</section>

	<label>
		Method
		<textarea rows="6" bind:value={method}></textarea>
		<small>One step per line</small>
	</label>

	<label>
		Notes
		<textarea rows="3" bind:value={notes}></textarea>
	</label>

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

	<div class="submit">
		<button type="submit" disabled={saving}>{saving ? 'Saving...' : submitLabel}</button>
		<a class="textlink" href={cancelHref}>Cancel</a>
	</div>
</form>

<style>
	.editor {
		max-width: 32rem;
	}
	.editor input:not([type='hidden']),
	.editor select,
	.editor textarea {
		width: 100%;
		max-width: 100%;
	}
	h2 {
		font-size: 1.1rem;
		margin: 1.25rem 0 0.5rem;
	}
	.hint,
	small {
		display: block;
		color: var(--text-dim);
		margin: 0 0 0.5rem;
	}
	.line {
		border: 1px solid var(--border);
		border-radius: 6px;
		margin: 0 0 0.75rem;
		padding: 0.5rem 0.75rem 0.75rem;
		min-width: 0;
	}
	legend {
		color: var(--text-dim);
		padding: 0 0.25rem;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.pair > * {
		min-width: 0;
	}
	.container-row {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: end;
		gap: 0.5rem;
	}
	.container-row button {
		margin-bottom: 0.75rem;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	.add {
		width: 100%;
	}
	[role='alert'] {
		margin: -0.5rem 0 0.75rem;
	}
	label [role='alert'] {
		display: block;
		margin: 0.25rem 0 0;
	}
	.line-warning {
		margin: 0 0 0.75rem;
	}
	.summary {
		margin: 1rem 0 0.75rem;
		padding: 0.75rem;
		background: var(--surface-alt);
		border-radius: 6px;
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
	.submit {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-top: 0.5rem;
	}
	.submit button {
		flex: 1;
	}
</style>
