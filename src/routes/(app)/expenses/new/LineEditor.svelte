<script lang="ts" module>
	import type { ItemKind, LineDraft } from './lines';

	/** Select value meaning "type a new one". */
	export const NEW = '__new';

	export type StockLine = {
		key: number;
		kind: 'stock';
		/** '' (none yet), an item id, or NEW. */
		itemId: string;
		newName: string;
		newKind: ItemKind;
		/** '' (none yet), a package id, or NEW. */
		packageId: string;
		newSize: string;
		newUnit: string;
		count: string;
		price: string;
		/** True once the person typed a price, so pre-fill leaves it alone. */
		priceTyped: boolean;
	};

	export type OtherLine = {
		key: number;
		kind: 'other';
		description: string;
		categoryId: string;
		amount: string;
	};

	export type Line = StockLine | OtherLine;

	export const defaultUnit = (kind: ItemKind) => (kind === 'ingredient' ? 'lb' : 'each');

	export function newStockLine(key: number): StockLine {
		return {
			key,
			kind: 'stock',
			itemId: '',
			newName: '',
			newKind: 'ingredient',
			packageId: '',
			newSize: '',
			newUnit: 'lb',
			count: '1',
			price: '',
			priceTyped: false
		};
	}

	export function fromDraft(d: LineDraft, key: number): Line {
		if (d.kind === 'other') return { key, ...d };
		const kind = d.newItem?.kind ?? 'ingredient';
		return {
			key,
			kind: 'stock',
			itemId: d.newItem ? NEW : (d.itemId ?? ''),
			newName: d.newItem?.name ?? '',
			newKind: kind,
			packageId: d.newPackage ? NEW : (d.packageId ?? ''),
			newSize: d.newPackage?.size ?? '',
			newUnit: d.newPackage?.unit ?? defaultUnit(kind),
			count: d.count,
			price: d.price,
			priceTyped: d.price !== ''
		};
	}

	/** A stock line nothing was entered on yet. It is left out of the save. */
	export function isBlankLine(l: Line): boolean {
		return (
			l.kind === 'stock' &&
			l.itemId === '' &&
			l.newName.trim() === '' &&
			l.price.trim() === '' &&
			l.count.trim() === '1'
		);
	}

	/** Field errors per line, keyed by the line's stable key so they never move to another line. */
	export type LineErrors = Record<number, Record<string, string>>;

	/** Maps the server's `lines.<i>.<field>` errors onto the keys of the lines that were sent, in order. */
	export function errorsByKey(
		fields: Record<string, string> | undefined,
		keys: number[]
	): LineErrors {
		const out: LineErrors = {};
		for (const [name, message] of Object.entries(fields ?? {})) {
			const m = /^lines\.(\d+)\.(\w+)$/.exec(name);
			const key = m ? keys[Number(m[1])] : undefined;
			if (!m || key === undefined) continue;
			(out[key] ??= {})[m[2]] = message;
		}
		return out;
	}

	export function toDraft(l: Line): LineDraft {
		if (l.kind === 'other') {
			const { description, categoryId, amount } = l;
			return { kind: 'other', description, categoryId, amount };
		}
		return {
			kind: 'stock',
			...(l.itemId === NEW
				? { newItem: { name: l.newName, kind: l.newKind } }
				: l.itemId
					? { itemId: l.itemId }
					: {}),
			...(l.packageId === NEW
				? { newPackage: { size: l.newSize, unit: l.newUnit } }
				: l.packageId
					? { packageId: l.packageId }
					: {}),
			count: l.count,
			price: l.price
		};
	}
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { summarizeExpense } from '../../../../lib/expense-math';
	import { formatMoney, moneyInput, parseMoney } from '../../../../lib/money';
	import { UNITS, type UnitId } from '../../../../lib/units';

	type Props = {
		lines: Line[];
		adjustment: string;
		/** The header amount as typed. */
		amount: string;
		/** The remembered payee matching what was typed, for price pre-fill. */
		payeeId: string | null;
		items: { id: string; name: string; kind: ItemKind; units: { id: string; label: string }[] }[];
		packages: { id: string; itemId: string; label: string }[];
		categories: { id: string; name: string }[];
		prices: { packageId: string; payeeId: string | null; priceEachCents: number }[];
		currency: string;
		/** Header-level errors (the adjustment). */
		fields: Record<string, string> | undefined;
		lineErrors: LineErrors;
	};

	let {
		lines = $bindable(),
		adjustment = $bindable(),
		amount,
		payeeId,
		items,
		packages,
		categories,
		prices,
		currency,
		fields,
		lineErrors = $bindable()
	}: Props = $props();

	const groups: { kind: ItemKind; label: string }[] = [
		{ kind: 'ingredient', label: 'Ingredients' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supplies' }
	];
	const kinds: { kind: ItemKind; label: string }[] = [
		{ kind: 'ingredient', label: 'Ingredient' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supply' }
	];
	const allUnits = (Object.keys(UNITS) as UnitId[]).map((u) => ({ id: u, label: UNITS[u].label }));

	const priceMap = $derived(
		new Map(prices.map((p) => [`${p.packageId}|${p.payeeId ?? ''}`, p.priceEachCents]))
	);
	const packagesFor = (itemId: string) => packages.filter((p) => p.itemId === itemId);
	const unitsFor = (l: StockLine) =>
		l.itemId === NEW ? allUnits : (items.find((i) => i.id === l.itemId)?.units ?? allUnits);
	const err = (key: number, field: string) => lineErrors[key]?.[field];

	function forget(key: number) {
		const { [key]: _, ...rest } = lineErrors;
		lineErrors = rest;
	}

	function remove(i: number) {
		forget(lines[i].key);
		lines.splice(i, 1);
	}

	async function focus(key: number, field: string) {
		await tick();
		document.getElementById(`line-${key}-${field}`)?.focus();
	}

	function add(kind: 'stock' | 'other') {
		const key = Math.max(-1, ...lines.map((l) => l.key)) + 1;
		lineErrors = {};
		lines.push(
			kind === 'stock'
				? newStockLine(key)
				: { key, kind: 'other', description: '', categoryId: '', amount: '' }
		);
		focus(key, kind === 'stock' ? 'item' : 'description');
	}

	/** Last price for this package at the current payee, else at any payee; only into an untyped price. */
	function fillPrice(l: StockLine) {
		if (l.priceTyped) return;
		const pkg = l.packageId && l.packageId !== NEW ? l.packageId : null;
		const cents = pkg
			? (priceMap.get(`${pkg}|${payeeId ?? ''}`) ?? priceMap.get(`${pkg}|`))
			: undefined;
		l.price = cents === undefined ? '' : moneyInput(cents);
	}

	function pickPackage(i: number, packageId: string) {
		const l = lines[i] as StockLine;
		l.packageId = packageId;
		if (packageId === NEW) {
			l.newUnit = unitsFor(l)[0]?.id ?? 'each';
		} else if (packageId) {
			const j = lines.findIndex(
				(o, k) =>
					k !== i && o.kind === 'stock' && o.itemId === l.itemId && o.packageId === packageId
			);
			if (j >= 0) {
				// Same package twice: count it on the existing line instead.
				const dupe = lines[j] as StockLine;
				dupe.count = String((Number(dupe.count) || 0) + 1);
				remove(i);
				focus(dupe.key, 'count');
				return;
			}
		}
		fillPrice(l);
		if (packageId) focus(l.key, packageId === NEW ? 'size' : 'count');
	}

	function pickItem(i: number, itemId: string) {
		const l = lines[i] as StockLine;
		l.itemId = itemId;
		if (itemId === NEW) {
			l.packageId = NEW;
			l.newUnit = defaultUnit(l.newKind);
			fillPrice(l);
			focus(l.key, 'name');
			return;
		}
		const options = packagesFor(itemId);
		// One size or none: skip a pointless choice.
		if (options.length === 1) pickPackage(i, options[0].id);
		else if (options.length === 0) pickPackage(i, NEW);
		else {
			l.packageId = '';
			fillPrice(l);
			focus(l.key, 'package');
		}
	}

	function pickNewKind(l: StockLine, kind: ItemKind) {
		l.newKind = kind;
		l.newUnit = defaultUnit(kind);
	}

	// Re-fill untyped prices when the payee settles (it changes on blur).
	$effect(() => {
		void payeeId;
		untrack(() => {
			for (const l of lines) if (l.kind === 'stock') fillPrice(l);
		});
	});

	const cents = (text: string, allowNegative = false) => {
		try {
			return parseMoney(text, { allowNegative }) ?? 0;
		} catch {
			return 0;
		}
	};
	const lineCents = (l: Line) => {
		if (l.kind === 'other') return cents(l.amount);
		const count = Number(l.count);
		return Number.isFinite(count) && count > 0 ? Math.round(count * cents(l.price)) : 0;
	};
	const money = (c: number) => formatMoney(c, currency, 'en-US');

	const summary = $derived.by(() => {
		const each = lines.map(lineCents);
		const subtotal = each.reduce((a, b) => a + b, 0);
		const adj = cents(adjustment, true);
		if (subtotal === 0 && adj !== 0)
			return { error: 'Add line amounts to spread tax or discounts', subtotal, adj };
		if (subtotal + adj < 0)
			return { error: "Discounts can't be more than the lines", subtotal, adj };
		const paid = cents(amount);
		const s = summarizeExpense(paid, each, adj);
		// Until the amount paid is typed there is no personal part to show or complain about.
		return {
			subtotal,
			adj,
			business: s.businessCents,
			personal: paid > 0 ? s.personalCents : undefined,
			error:
				paid > 0 && s.personalCents < 0
					? `The lines come to ${money(s.businessCents)}, more than the amount paid`
					: null
		};
	});
</script>

<div class="editor">
	{#each lines as l, i (l.key)}
		<fieldset class="line">
			<legend>{l.kind === 'stock' ? 'Stock item' : 'Other'} {i + 1}</legend>
			{#if l.kind === 'stock'}
				<label>
					Item
					<select
						id="line-{l.key}-item"
						value={l.itemId}
						onchange={(e) => pickItem(i, e.currentTarget.value)}
					>
						<option value="" disabled>Choose an item</option>
						{#each groups as g (g.kind)}
							{@const list = items.filter((it) => it.kind === g.kind)}
							{#if list.length}
								<optgroup label={g.label}>
									{#each list as it (it.id)}<option value={it.id}>{it.name}</option>{/each}
								</optgroup>
							{/if}
						{/each}
						<option value={NEW}>New item...</option>
					</select>
				</label>
				{#if l.itemId === NEW}
					<div class="pair">
						<label>
							New item name
							<input id="line-{l.key}-name" autocomplete="off" bind:value={l.newName} />
						</label>
						<label>
							Kind
							<select
								value={l.newKind}
								onchange={(e) => pickNewKind(l, e.currentTarget.value as ItemKind)}
							>
								{#each kinds as k (k.kind)}<option value={k.kind}>{k.label}</option>{/each}
							</select>
						</label>
					</div>
				{/if}
				{#if err(l.key, 'item')}<p role="alert">{err(l.key, 'item')}</p>{/if}

				{#if l.itemId && l.itemId !== NEW}
					<label>
						Package
						<select
							id="line-{l.key}-package"
							value={l.packageId}
							onchange={(e) => pickPackage(i, e.currentTarget.value)}
						>
							<option value="" disabled>Choose a size</option>
							{#each packagesFor(l.itemId) as p (p.id)}<option value={p.id}>
									{p.label}
								</option>{/each}
							<option value={NEW}>New size...</option>
						</select>
					</label>
				{/if}
				{#if l.packageId === NEW}
					<div class="pair">
						<label>
							Size
							<input
								id="line-{l.key}-size"
								inputmode="decimal"
								autocomplete="off"
								bind:value={l.newSize}
							/>
						</label>
						<label>
							Unit
							<select bind:value={l.newUnit}>
								{#each unitsFor(l) as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
							</select>
						</label>
					</div>
				{/if}
				{#if err(l.key, 'package')}<p role="alert">{err(l.key, 'package')}</p>{/if}

				<div class="pair">
					<label>
						How many
						<input
							id="line-{l.key}-count"
							inputmode="decimal"
							autocomplete="off"
							bind:value={l.count}
						/>
						{#if err(l.key, 'count')}<span role="alert">{err(l.key, 'count')}</span>{/if}
					</label>
					<label>
						Price each
						<input
							id="line-{l.key}-price"
							inputmode="decimal"
							autocomplete="off"
							bind:value={l.price}
							oninput={() => (l.priceTyped = l.price !== '')}
						/>
						{#if err(l.key, 'price')}<span role="alert">{err(l.key, 'price')}</span>{/if}
					</label>
				</div>
			{:else}
				<label>
					Description
					<input id="line-{l.key}-description" autocomplete="off" bind:value={l.description} />
				</label>
				{#if err(l.key, 'description')}<p role="alert">{err(l.key, 'description')}</p>{/if}
				<div class="pair">
					<label>
						Category
						<select bind:value={l.categoryId}>
							<option value="" disabled>Choose</option>
							{#each categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
						</select>
						{#if err(l.key, 'category')}<span role="alert">{err(l.key, 'category')}</span>{/if}
					</label>
					<label>
						Amount
						<input inputmode="decimal" autocomplete="off" bind:value={l.amount} />
						{#if err(l.key, 'amount')}<span role="alert">{err(l.key, 'amount')}</span>{/if}
					</label>
				</div>
			{/if}
			<button type="button" class="alt" onclick={() => remove(i)}>Remove</button>
		</fieldset>
	{/each}

	<div class="adds">
		<button type="button" class="alt" onclick={() => add('stock')}>Add stock item</button>
		<button type="button" class="alt" onclick={() => add('other')}>Add other</button>
	</div>

	<label>
		Tax and discounts (+/-)
		<input name="adjustment" inputmode="decimal" autocomplete="off" bind:value={adjustment} />
		<small>Sales tax, coupons and store discounts. Use a minus sign for a discount.</small>
	</label>
	{#if fields?.adjustment}<p role="alert">{fields.adjustment}</p>{/if}

	<dl class="summary" aria-live="polite">
		<dt>Items</dt>
		<dd>{money(summary.subtotal)}</dd>
		<dt>Tax and discounts</dt>
		<dd>{money(summary.adj)}</dd>
		{#if summary.business !== undefined}
			<dt>Business total</dt>
			<dd>{money(summary.business)}</dd>
		{/if}
		{#if summary.personal !== undefined}
			<dt>Personal / not business</dt>
			<dd>{money(summary.personal)}</dd>
		{/if}
	</dl>
	{#if summary.error}<p role="alert">{summary.error}</p>{/if}
</div>

<style>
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
	input,
	select {
		width: 100%;
		max-width: 100%;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.pair > * {
		min-width: 0;
	}
	.adds {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	small {
		display: block;
		color: var(--text-dim);
	}
	[role='alert'] {
		margin: -0.5rem 0 0.75rem;
	}
	label [role='alert'] {
		display: block;
		margin: 0.25rem 0 0;
	}
	.summary {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.25rem 1rem;
		margin: 0 0 0.75rem;
		padding: 0.75rem;
		background: var(--surface-alt);
		border-radius: 6px;
	}
	.summary dt,
	.summary dd {
		margin: 0;
	}
	.summary dd {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
</style>
