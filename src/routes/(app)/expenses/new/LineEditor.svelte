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
		/** Canonical codes scanned onto this line; remembered on its package at save. */
		barcodes: string[];
	};

	export type OtherLine = {
		key: number;
		kind: 'other';
		description: string;
		categoryId: string;
		amount: string;
	};

	export type ResaleLine = {
		key: number;
		kind: 'resale';
		/** '' (none yet) or a product id. */
		productId: string;
		count: string;
		price: string;
	};

	export type Line = StockLine | OtherLine | ResaleLine;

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
			priceTyped: false,
			barcodes: []
		};
	}

	export function fromDraft(d: LineDraft, key: number): Line {
		if (d.kind === 'other' || d.kind === 'resale') return { key, ...d };
		const kind = d.newItem?.kind ?? 'ingredient';
		return {
			key,
			kind: 'stock',
			itemId: d.newItem ? NEW : (d.itemId ?? ''),
			newName: d.newItem?.name ?? '',
			newKind: kind,
			packageId: d.packageId ?? (d.newPackage ? NEW : ''),
			newSize: d.newPackage?.size ?? '',
			newUnit: d.newPackage?.unit ?? defaultUnit(kind),
			count: d.count,
			price: d.price,
			priceTyped: d.price !== '',
			barcodes: [...(d.barcodes ?? [])]
		};
	}

	/** A stock line nothing was entered on yet. It is left out of the save. */
	export function isBlankLine(l: Line): boolean {
		if (l.kind === 'resale')
			return l.productId === '' && l.price.trim() === '' && l.count.trim() === '1';
		return (
			l.kind === 'stock' &&
			l.itemId === '' &&
			l.newName.trim() === '' &&
			l.price.trim() === '' &&
			l.count.trim() === '1' &&
			l.barcodes.length === 0
		);
	}

	export type BarcodeHit = { code: string; packageId: string; itemId: string };
	export type ScanResult = 'added' | 'more' | 'unknown' | 'unknown-again';

	const plusCount = (count: string, n: number) => String((Number(count) || 0) + n);

	/** A looked-up name, remembered with the code it was looked up for. */
	export type Suggestion = { code: string; name: string };

	/** The name to offer on a line: only one looked up for the line's own barcode, while it has no item. */
	export function suggestionFor(
		line: Line,
		suggestions: Record<number, Suggestion | undefined>
	): string | null {
		if (line.kind !== 'stock' || line.itemId !== '') return null;
		const s = suggestions[line.key];
		return s && line.barcodes[0] === s.code ? s.name : null;
	}

	/**
	 * Puts one scanned code onto the lines: a known code fills or counts its package's line, an
	 * unknown one gets a line that asks which item it is (once; scanning it again counts it).
	 * Pure: returns a new array, with a copy of any line it changed.
	 */
	export function applyScan(
		lines: Line[],
		code: string,
		hits: BarcodeHit[],
		nextKey: number
	): { lines: Line[]; key: number; result: ScanResult } {
		const hit = hits.find((h) => h.code === code);
		const at = lines.findIndex((l) =>
			l.kind !== 'stock' ? false : hit ? l.packageId === hit.packageId : l.barcodes.includes(code)
		);
		if (at >= 0) {
			const l = lines[at] as StockLine;
			const out = [...lines];
			out[at] = { ...l, barcodes: [...l.barcodes], count: plusCount(l.count, 1) };
			return { lines: out, key: nextKey, result: hit ? 'more' : 'unknown-again' };
		}
		const line = hit
			? { ...newStockLine(nextKey), itemId: hit.itemId, packageId: hit.packageId }
			: { ...newStockLine(nextKey), barcodes: [code] };
		return { lines: [...lines, line], key: nextKey + 1, result: hit ? 'added' : 'unknown' };
	}

	/** Counts `source` on `target` (same package): adds the counts and keeps every barcode. */
	export function mergeLines(target: StockLine, source: StockLine): void {
		target.count = plusCount(target.count, Number(source.count) || 0);
		for (const c of source.barcodes) if (!target.barcodes.includes(c)) target.barcodes.push(c);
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
		if (l.kind === 'resale') {
			const { productId, count, price } = l;
			return { kind: 'resale', productId, count, price };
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
					? {
							packageId: l.packageId,
							// A package that lost its size is sent with the size bought; others ignore it.
							...(l.newSize !== '' ? { newPackage: { size: l.newSize, unit: l.newUnit } } : {})
						}
					: {}),
			count: l.count,
			price: l.price,
			...(l.barcodes.length ? { barcodes: [...l.barcodes] } : {})
		};
	}
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import { displayBarcode } from '../../../../lib/barcodes';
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
		/** Products with no content lines, bought to resell. */
		products?: { id: string; name: string }[];
		items: { id: string; name: string; kind: ItemKind; units: { id: string; label: string }[] }[];
		packages: { id: string; itemId: string; label: string; needsSize: boolean }[];
		categories: { id: string; name: string }[];
		prices: { packageId: string; payeeId: string | null; priceEachCents: number }[];
		/** Package barcodes the app knows, by canonical code. */
		barcodes: BarcodeHit[];
		currency: string;
		/** Whether to ask Open Food Facts (through the server) to name unknown barcodes. */
		lookupEnabled?: boolean;
		/** Header-level errors (the adjustment). */
		fields: Record<string, string> | undefined;
		lineErrors: LineErrors;
	};

	let {
		lines = $bindable(),
		adjustment = $bindable(),
		amount,
		payeeId,
		products = [],
		items,
		packages,
		categories,
		prices,
		barcodes,
		currency,
		lookupEnabled = false,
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
	const sizeNeeded = (l: StockLine) =>
		l.packageId !== NEW && packages.some((p) => p.id === l.packageId && p.needsSize);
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

	function add(kind: 'stock' | 'other' | 'resale') {
		const key = Math.max(-1, ...lines.map((l) => l.key)) + 1;
		lineErrors = {};
		lines.push(
			kind === 'stock'
				? newStockLine(key)
				: kind === 'resale'
					? { key, kind: 'resale', productId: '', count: '1', price: '' }
					: { key, kind: 'other', description: '', categoryId: '', amount: '' }
		);
		focus(key, kind === 'stock' ? 'item' : kind === 'resale' ? 'product' : 'description');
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
			// A size typed for another choice doesn't carry over.
			l.newSize = '';
			l.newUnit = unitsFor(l)[0]?.id ?? 'each';
			const j = lines.findIndex(
				(o, k) =>
					k !== i && o.kind === 'stock' && o.itemId === l.itemId && o.packageId === packageId
			);
			if (j >= 0) {
				// Same package twice: count it on the existing line instead, keeping any barcode.
				const dupe = lines[j] as StockLine;
				mergeLines(dupe, l);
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

	let scanner = $state<ReturnType<typeof BarcodeScanner>>();

	/** Opens the camera for continuous scanning onto the lines. */
	export function openCamera() {
		return scanner?.openCamera();
	}

	const nameOf = (l: StockLine) =>
		l.itemId === NEW
			? l.newName.trim() || 'New barcode'
			: (items.find((it) => it.id === l.itemId)?.name ?? 'New barcode');

	/** Suggested names from the lookup, by line key. A failed lookup adds nothing. */
	let suggestions = $state<Record<number, Suggestion | undefined>>({});

	async function suggest(key: number, code: string) {
		try {
			const res = await fetch(`/inventory/barcode-name?code=${encodeURIComponent(code)}`);
			if (!res.ok) return;
			const { name } = (await res.json()) as { name: string | null };
			if (name) suggestions[key] = { code, name };
		} catch {
			// Never blocks: no suggestion is shown.
		}
	}

	function useSuggestion(i: number) {
		const l = lines[i] as StockLine;
		const name = suggestionFor(l, suggestions);
		if (!name) return;
		l.itemId = NEW;
		l.newName = name;
		l.packageId = NEW;
		l.newUnit = defaultUnit(l.newKind);
		fillPrice(l);
		focus(l.key, 'size');
	}

	function onscan(code: string) {
		// A blank line (opened but untouched) gives way to the scanned ones.
		const kept = lines.filter((l) => !isBlankLine(l));
		const r = applyScan(kept, code, barcodes, Math.max(-1, ...lines.map((l) => l.key)) + 1);
		if (kept.length !== lines.length) lineErrors = {};
		lines = r.lines;
		if (r.result === 'added') {
			const l = lines[lines.length - 1] as StockLine;
			fillPrice(l);
			const label = packages.find((p) => p.id === l.packageId)?.label ?? '';
			return { message: `Added ${nameOf(l)}, ${label}`, keepOpen: true };
		}
		if (r.result === 'unknown') {
			focus(r.key - 1, 'item');
			// Not awaited, so the prompt shows first.
			if (lookupEnabled) void suggest(r.key - 1, code);
			return { message: 'New barcode - which item, and what size package?', keepOpen: false };
		}
		const l = lines.find(
			(o) =>
				o.kind === 'stock' &&
				(r.result === 'more'
					? o.packageId === barcodes.find((h) => h.code === code)?.packageId
					: o.barcodes.includes(code))
		) as StockLine;
		return { message: `${nameOf(l)} - now ${l.count}`, keepOpen: true };
	}

	function pickNewKind(l: StockLine, kind: ItemKind) {
		l.newKind = kind;
		l.newUnit = defaultUnit(kind);
	}

	// Re-fill untyped prices when the payee settles (it changes on blur).
	// A scanned package that needs a size starts on its item's own unit, not the default.
	$effect(() => {
		for (const l of lines) {
			if (l.kind !== 'stock' || !sizeNeeded(l)) continue;
			const options = unitsFor(l);
			if (options.length && !options.some((u) => u.id === l.newUnit)) l.newUnit = options[0].id;
		}
	});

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
	<BarcodeScanner
		bind:this={scanner}
		id="expense-scan"
		label="Scan or type a barcode"
		continuous
		{onscan}
	/>

	{#each lines as l, i (l.key)}
		<fieldset class="line">
			<legend>
				{l.kind === 'stock' ? 'Stock item' : l.kind === 'resale' ? 'Product to resell' : 'Other'}
				{i + 1}
			</legend>
			{#if l.kind === 'stock'}
				{#if l.barcodes.length && l.itemId === ''}
					<p class="hint">
						New barcode {displayBarcode(l.barcodes[0])} - which item, and what size package?
					</p>
					{#if suggestionFor(l, suggestions)}
						<button type="button" class="suggest" onclick={() => useSuggestion(i)}>
							Use "{suggestionFor(l, suggestions)}" as a new item
						</button>
					{/if}
				{/if}
				{#if err(l.key, 'barcode')}<p role="alert" class="barcode-error">
						{err(l.key, 'barcode')}
					</p>{/if}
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
				{#if l.packageId === NEW || sizeNeeded(l)}
					{#if sizeNeeded(l)}<p><strong>Size needed</strong></p>{/if}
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
			{:else if l.kind === 'resale'}
				<label>
					Product
					<select id="line-{l.key}-product" bind:value={l.productId}>
						<option value="" disabled>Choose a product</option>
						{#each products as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
					</select>
				</label>
				{#if err(l.key, 'product')}<p role="alert">{err(l.key, 'product')}</p>{/if}
				<div class="pair">
					<label>
						How many
						<input
							id="line-{l.key}-count"
							inputmode="numeric"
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
		{#if products.length}
			<button type="button" class="alt" onclick={() => add('resale')}>Add product to resell</button>
		{/if}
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
	.suggest {
		min-height: 44px;
		margin: 0 0 0.5rem;
	}
	.hint {
		margin: 0 0 0.5rem;
		font-weight: 600;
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
	.barcode-error {
		margin: 0 0 0.5rem;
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
