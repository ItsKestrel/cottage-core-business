<script lang="ts" module>
	import {
		centsOf,
		lineCents,
		NEW,
		type ItemKind,
		type Line,
		type LineDraft,
		type LineErrors,
		type OtherLine,
		type ResaleLine,
		type StockLine
	} from './lines';

	// The line shapes and money helpers live in lines.ts (pure, shared with the row text);
	// they are re-exported here so existing imports keep working.
	export { centsOf, lineCents, NEW };
	export type { Line, LineErrors, OtherLine, ResaleLine, StockLine };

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
	import { onMount, tick, untrack } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import { transport } from '../../../../lib/impl/transport';
	import { moneyInput } from '../../../../lib/money';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import AddRow, { type AddPick } from './AddRow.svelte';
	import LineSheet from './LineSheet.svelte';
	import {
		lastPrice,
		needsSize,
		perUnitText,
		rowSummary,
		WARN_PILLS,
		type PackageOption,
		type PriceOption
	} from './lines';

	type Props = {
		lines: Line[];
		/** The remembered payee matching what was typed, for price pre-fill. */
		payeeId: string | null;
		/** Products with no content lines, bought to resell. */
		products?: { id: string; name: string }[];
		items: { id: string; name: string; kind: ItemKind; units: { id: string; label: string }[] }[];
		packages: PackageOption[];
		categories: { id: string; name: string }[];
		prices: PriceOption[];
		/** Package barcodes the app knows, by canonical code. */
		barcodes: BarcodeHit[];
		/** Whether to ask Open Food Facts (through the server) to name unknown barcodes. */
		lookupEnabled?: boolean;
		currency?: string;
		lineErrors: LineErrors;
	};

	let {
		lines = $bindable(),
		payeeId,
		products = [],
		items,
		packages,
		categories,
		prices,
		barcodes,
		lookupEnabled = false,
		currency = 'USD',
		lineErrors = $bindable()
	}: Props = $props();

	const allUnits = (Object.keys(UNITS) as UnitId[]).map((u) => ({ id: u, label: UNITS[u].label }));

	const packagesFor = (itemId: string) => packages.filter((p) => p.itemId === itemId);
	const unitsFor = (l: StockLine) =>
		l.itemId === NEW ? allUnits : (items.find((i) => i.id === l.itemId)?.units ?? allUnits);

	const ctx = $derived({
		items,
		packages,
		products,
		categories,
		prices,
		payeeId,
		currency,
		lineErrors
	});

	/** The line whose sheet is open, by key. */
	let sheetKey = $state<number | null>(null);
	const sheetLine = $derived(lines.find((l) => l.key === sheetKey));
	let addRow = $state<ReturnType<typeof AddRow>>();

	function forget(key: number) {
		const { [key]: _, ...rest } = lineErrors;
		lineErrors = rest;
	}

	function remove(i: number) {
		const key = lines[i].key;
		forget(key);
		if (sheetKey === key) sheetKey = null;
		lines.splice(i, 1);
	}

	/** Focuses one field in the open sheet, or its first field when that one isn't there. */
	async function focus(key: number, field: string) {
		await tick();
		const el =
			document.getElementById(`line-${key}-${field}`) ??
			document
				.getElementById(`line-${key}-sheet`)
				?.querySelector<HTMLElement>('input, select, textarea');
		el?.focus();
	}

	function openSheet(key: number, field = '') {
		sheetKey = key;
		void focus(key, field);
	}

	/** An "other" line nothing was typed on; like a blank line, closing its sheet drops it. */
	const isEmptyOther = (l: Line) =>
		l.kind === 'other' &&
		l.description.trim() === '' &&
		l.categoryId === '' &&
		l.amount.trim() === '';

	async function closeSheet() {
		const key = sheetKey;
		sheetKey = null;
		const i = lines.findIndex((l) => l.key === key);
		if (i >= 0 && (isBlankLine(lines[i]) || isEmptyOther(lines[i]))) remove(i);
		await tick();
		const row = key === null ? null : document.getElementById(`row-${key}`);
		if (row) row.focus();
		else addRow?.focus();
	}

	function removeFromSheet() {
		const i = lines.findIndex((l) => l.key === sheetKey);
		if (i >= 0) remove(i);
		void closeSheet();
	}

	const nextKey = () => Math.max(-1, ...lines.map((l) => l.key)) + 1;

	function add(kind: 'stock' | 'other' | 'resale', productId = '') {
		const key = nextKey();
		lineErrors = {};
		lines.push(
			kind === 'stock'
				? newStockLine(key)
				: kind === 'resale'
					? { key, kind: 'resale', productId, count: '1', price: '' }
					: { key, kind: 'other', description: '', categoryId: '', amount: '' }
		);
		openSheet(
			key,
			kind === 'stock'
				? 'item'
				: kind === 'resale'
					? productId
						? 'count'
						: 'product'
					: 'description'
		);
		return key;
	}

	/** A match picked in the add row becomes a line, with its sheet open. */
	function addPicked(pick: AddPick) {
		if (pick.kind === 'resale') {
			add('resale', pick.id);
			return;
		}
		const key = add('stock');
		const i = lines.length - 1;
		if (pick.kind === 'new') {
			(lines[i] as StockLine).newName = pick.name;
			pickItem(i, NEW);
			void focus(key, 'size');
		} else pickItem(i, pick.id);
	}

	/** Opens the sheet of the first line with an error (after a refused save). */
	export function openFirstError() {
		const l = lines.find((o) => Object.keys(lineErrors[o.key] ?? {}).length > 0);
		if (!l) return;
		const field = Object.keys(lineErrors[l.key])[0];
		openSheet(l.key, field === 'barcode' ? 'item' : field);
	}

	/** Last price for this package at the current payee, else at any payee; only into an untyped price. */
	function fillPrice(l: StockLine) {
		if (l.priceTyped) return;
		const cents =
			l.packageId && l.packageId !== NEW ? lastPrice(prices, l.packageId, payeeId) : undefined;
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
				if (sheetKey === l.key) sheetKey = dupe.key;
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
			const res = await transport.request(`/inventory/barcode?code=${encodeURIComponent(code)}`);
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
		const r = applyScan(kept, code, barcodes, nextKey());
		if (kept.length !== lines.length) lineErrors = {};
		if (sheetKey !== null && !kept.some((l) => l.key === sheetKey)) sheetKey = null;
		lines = r.lines;
		if (r.result === 'added') {
			const l = lines[lines.length - 1] as StockLine;
			fillPrice(l);
			const label = packages.find((p) => p.id === l.packageId)?.label ?? '';
			return { message: `Added ${nameOf(l)}, ${label}`, keepOpen: true };
		}
		if (r.result === 'unknown') {
			// Its sheet asks which item it is.
			openSheet(r.key - 1, 'item');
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

	const sheetTitle = (l: Line) =>
		l.kind === 'stock'
			? rowSummary(l, ctx).title
			: l.kind === 'resale'
				? 'Product to resell'
				: 'Other line';

	// A scanned package that needs a size starts on its item's own unit, not the default.
	$effect(() => {
		for (const l of lines) {
			if (l.kind !== 'stock' || !needsSize(l, packages)) continue;
			const options = unitsFor(l);
			if (options.length && !options.some((u) => u.id === l.newUnit)) l.newUnit = options[0].id;
		}
	});

	// Re-fill untyped prices when the payee settles (it changes on blur).
	$effect(() => {
		void payeeId;
		untrack(() => {
			for (const l of lines) if (l.kind === 'stock') fillPrice(l);
		});
	});

	// Rows that come back from a refused save open the first one with an error.
	onMount(() => openFirstError());
</script>

<div class="editor">
	<BarcodeScanner
		bind:this={scanner}
		id="expense-scan"
		label="Scan or type a barcode"
		continuous
		{onscan}
	/>

	{#if lines.length}
		<table class="rows">
			<thead>
				<tr>
					<th scope="col">Item</th>
					<th scope="col">Bought</th>
					<th scope="col" class="n">Price</th>
				</tr>
			</thead>
			<tbody>
				{#each lines as l (l.key)}
					{@const r = rowSummary(l, ctx)}
					<!-- The whole row opens the sheet for a mouse or finger; the button is the keyboard way in. -->
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
					<tr onclick={() => openSheet(l.key)}>
						<td>
							<button
								type="button"
								class="row-btn"
								id="row-{l.key}"
								onclick={(e) => {
									e.stopPropagation();
									openSheet(l.key);
								}}
							>
								<span class="title">{r.title}</span>
								{#if r.pill}
									<span class="pill" class:warn={WARN_PILLS.includes(r.pill)}>{r.pill}</span>
								{/if}
							</button>
						</td>
						<td>{r.bought}</td>
						<td class="n">
							{r.amountText}{#if r.rise}<span
									class="up"
									role="img"
									aria-label="Price up from last time"
								>
									▲
								</span>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	<AddRow
		bind:this={addRow}
		{items}
		{products}
		onpick={addPicked}
		onother={() => add('other')}
		onresale={() => add('resale')}
		onscan={openCamera}
		onbarcode={(code) => onscan(code).message}
	/>

	<Sheet
		title={sheetLine ? sheetTitle(sheetLine) : ''}
		open={sheetLine !== undefined}
		onclose={closeSheet}
		autofocus={false}
	>
		{#each lines as l, i (l.key)}
			{#if l.key === sheetKey}
				<div id="line-{l.key}-sheet">
					<LineSheet
						bind:line={lines[i]}
						errors={lineErrors[l.key] ?? {}}
						{items}
						{packages}
						{products}
						{categories}
						suggestion={suggestionFor(l, suggestions)}
						perUnit={l.kind === 'stock' ? perUnitText(l, ctx) : null}
						onpickitem={(id) => pickItem(i, id)}
						onpickpackage={(id) => pickPackage(i, id)}
						onpicknewkind={(k) => pickNewKind(l as StockLine, k)}
						onusesuggestion={() => useSuggestion(i)}
						onpricetyped={() => {
							if (l.kind === 'stock') l.priceTyped = l.price !== '';
						}}
						ondone={closeSheet}
						onremove={removeFromSheet}
					/>
				</div>
			{/if}
		{/each}
	</Sheet>
</div>

<style>
	.rows {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		margin-bottom: 0.25rem;
	}
	th {
		text-align: left;
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--text-dim);
		padding: 0.25rem 0.25rem;
		border-bottom: 1px solid var(--border);
	}
	th:first-child {
		width: 50%;
	}
	th.n {
		width: 6rem;
	}
	td {
		padding: 0 0.25rem;
		border-bottom: 1px solid var(--border);
		vertical-align: middle;
		overflow-wrap: anywhere;
	}
	tr {
		cursor: pointer;
	}
	.n {
		text-align: right;
		white-space: nowrap;
	}
	.row-btn {
		display: block;
		width: 100%;
		min-height: 44px;
		padding: 0.35rem 0;
		text-align: left;
		background: none;
		color: var(--text);
		border: 0;
		box-shadow: none;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.pill {
		display: inline-block;
		margin-left: 0.25rem;
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.05rem 0.45rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		color: var(--text-dim);
	}
	.pill.warn {
		border-color: var(--warn);
		color: var(--warn);
		background: var(--warn-soft);
	}
	.up {
		margin-left: 0.2rem;
		color: var(--warn);
	}
</style>
