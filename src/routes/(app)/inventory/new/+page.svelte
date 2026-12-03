<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import { displayBarcode } from '../../../../lib/barcodes';
	import { UNITS, type Dimension, type UnitId } from '../../../../lib/units';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const dimensions: { id: Dimension; label: string; fallback: UnitId }[] = [
		{ id: 'mass', label: 'Weight', fallback: 'lb' },
		{ id: 'volume', label: 'Volume', fallback: 'cup' },
		{ id: 'count', label: 'Count', fallback: 'each' }
	];
	const unitsByDimension = (d: Dimension) =>
		(Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === d);

	// svelte-ignore state_referenced_locally
	let dimension = $state<Dimension>((form?.values?.dimension as Dimension) ?? 'mass');
	// svelte-ignore state_referenced_locally
	let unit = $state<string>(form?.values?.displayUnit ?? 'lb');
	const v = $derived(form?.values);
	// svelte-ignore state_referenced_locally
	let name = $state(form?.values?.name ?? '');
	// svelte-ignore state_referenced_locally
	let kind = $state(form?.values?.kind ?? 'ingredient');
	// svelte-ignore state_referenced_locally
	let minimum = $state(form?.values?.minimum ?? '');
	// svelte-ignore state_referenced_locally
	let onHand = $state(form?.values?.onHand ?? '');
	// svelte-ignore state_referenced_locally
	let cost = $state(form?.values?.cost ?? '');
	// svelte-ignore state_referenced_locally
	let category = $state(form?.values?.category ?? '');
	// svelte-ignore state_referenced_locally
	let gramsPerCup = $state(form?.values?.gramsPerCup ?? '');
	// svelte-ignore state_referenced_locally
	let gramsPerEach = $state(form?.values?.gramsPerEach ?? '');
	const unitLabel = $derived(UNITS[unit as UnitId]?.label ?? 'unit');

	// The package barcode. A scan, ?barcode= from the load, or a failed save all fill it.
	// svelte-ignore state_referenced_locally
	let barcode = $state(form?.values?.barcode ?? '');
	// svelte-ignore state_referenced_locally
	let packageSize = $state(form?.values?.packageSize ?? '');
	// svelte-ignore state_referenced_locally
	let packageLabel = $state(form?.values?.packageLabel ?? '');
	// null follows the item's unit.
	// svelte-ignore state_referenced_locally
	let packageUnitChoice = $state<string | null>(form?.values?.packageUnit ?? null);
	const packageUnit = $derived(packageUnitChoice ?? unit);
	const packageUnitLabel = $derived(UNITS[packageUnit as UnitId]?.label ?? '');
	let cardOpen = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));
	let scanner = $state<ReturnType<typeof BarcodeScanner>>();
	let known = $state<{
		code: string;
		itemId: string;
		itemName: string;
		packageLabel: string;
	} | null>(null);
	let scanNote = $state('');
	let scanCode = $state('');

	type Scan = {
		code: string;
		known: { itemId: string; itemName: string; packageLabel: string } | null;
		name: string | null;
	};

	function applyScan(scan: Scan) {
		if (scan.known) {
			known = { code: scan.code, ...scan.known };
			barcode = '';
			scanNote = '';
			return;
		}
		known = null;
		barcode = displayBarcode(scan.code);
		cardOpen = true;
		scanCode = displayBarcode(scan.code);
		if (!name.trim() && scan.name) {
			name = scan.name;
			scanNote = 'Name found online. Check it, then say what size the package is.';
		} else if (name.trim()) {
			scanNote = 'Now say what size the package is.';
		} else {
			scanNote = 'Type the name, then say what size the package is.';
		}
	}

	// Typing a different code makes the "Already in Inventory" box stale.
	$effect(() => {
		if (barcode) known = null;
	});

	// svelte-ignore state_referenced_locally
	if (data.scan && !form) applyScan(data.scan);
	// svelte-ignore state_referenced_locally
	if (form?.values?.barcode) cardOpen = true;

	async function lookup(code: string) {
		let answer: Scan = { code, known: null, name: null };
		try {
			const res = await fetch(`/inventory/barcode?code=${encodeURIComponent(code)}`);
			if (res.ok) {
				const body = (await res.json()) as Partial<Scan>;
				answer = { code: body.code ?? code, known: body.known ?? null, name: body.name ?? null };
			}
		} catch {
			// A failed lookup is the same as no name found.
		}
		applyScan(answer);
		scanner?.clearStatus();
	}

	function onscan(code: string) {
		void lookup(code);
		return { message: 'Checking...' };
	}

	async function openScanner() {
		cardOpen = true;
		await tick();
		await scanner?.openCamera();
	}

	async function scanAnother() {
		known = null;
		barcode = '';
		await openScanner();
	}

	const kinds = [
		{ id: 'ingredient', label: 'Ingredient' },
		{ id: 'packaging', label: 'Packaging' },
		{ id: 'supply', label: 'Supply' }
	];
	// The conversions fold opens when something in it was typed or failed.
	const conversionsOpen = $derived(
		!!(
			form?.values?.category ||
			form?.values?.gramsPerCup ||
			form?.values?.gramsPerEach ||
			form?.fields?.displayUnit ||
			form?.fields?.gramsPerCup ||
			form?.fields?.gramsPerEach
		)
	);

	function pickDimension(e: Event) {
		dimension = (e.currentTarget as HTMLSelectElement).value as Dimension;
		unit = dimensions.find((d) => d.id === dimension)!.fallback;
		packageUnitChoice = null;
	}
</script>

<svelte:head><title>Add item</title></svelte:head>

<a class="textlink back" href="/inventory">← Inventory</a>
<div class="head">
	<h1>Add item</h1>
	{#if mounted}<button type="button" class="alt" onclick={openScanner}>Scan barcode</button>{/if}
</div>

{#if known}
	<div class="found" role="status">
		<strong>Already in Inventory</strong>
		<p>{displayBarcode(known.code)} is on {known.itemName}, {known.packageLabel}.</p>
		<div class="found-actions">
			<a class="btn" href="/inventory/{known.itemId}">Open {known.itemName}</a>
			<button type="button" class="alt" onclick={scanAnother}>Scan another</button>
		</div>
	</div>
{/if}
{#if scanNote && !known}<p class="note" role="status">
		<b>New barcode {scanCode}</b> · {scanNote}
	</p>{/if}

<form method="post" use:enhance>
	<div class="grid">
		<div class="col">
			<section class="card item" aria-labelledby="c-item">
				<h2 id="c-item">Item</h2>
				<label>
					Name
					<input name="name" required autocomplete="off" bind:value={name} />
				</label>
				{#if form?.fields?.name}
					<p role="alert">
						{form.fields.name}
						{#if form.archivedId}
							- <a class="textlink" href="/inventory/{form.archivedId}">Open the archived item</a>
						{/if}
					</p>
				{/if}

				<div class="field" role="radiogroup" aria-labelledby="kind-l">
					<span id="kind-l">Kind</span>
					<div class="seg">
						{#each kinds as k (k.id)}
							<label>
								<input type="radio" name="kind" value={k.id} bind:group={kind} />
								<span>{k.label}</span>
							</label>
						{/each}
					</div>
				</div>

				<label>
					Measured by
					<select name="dimension" value={dimension} onchange={pickDimension}>
						{#each dimensions as d (d.id)}
							<option value={d.id}>{d.label}</option>
						{/each}
					</select>
				</label>
				{#if form?.fields?.dimension}<p role="alert">{form.fields.dimension}</p>{/if}

				<label>
					Shown in
					<select name="displayUnit" bind:value={unit} onchange={() => (packageUnitChoice = null)}>
						{#each unitsByDimension(dimension) as u (u)}
							<option value={u}>{UNITS[u].label}</option>
						{/each}
					</select>
				</label>
				{#if form?.fields?.displayUnit}<p role="alert">{form.fields.displayUnit}</p>{/if}

				<label>
					Category <small>(optional)</small>
					<input name="category" list="categories" autocomplete="off" bind:value={category} />
					<datalist id="categories">
						{#each data.categories as c (c)}<option value={c}></option>{/each}
					</datalist>
				</label>
			</section>

			<section class="card conv" aria-labelledby="c-conv">
				<details open={conversionsOpen}>
					<summary><h2 id="c-conv">Conversions</h2></summary>
					<label>
						1 cup weighs (g)
						<input name="gramsPerCup" inputmode="decimal" bind:value={gramsPerCup} />
						<small>Lets you use cups and weights for the same item.</small>
					</label>
					{#if form?.fields?.gramsPerCup}<p role="alert">{form.fields.gramsPerCup}</p>{/if}
					<label>
						One weighs (g)
						<input name="gramsPerEach" inputmode="decimal" bind:value={gramsPerEach} />
					</label>
					{#if form?.fields?.gramsPerEach}<p role="alert">{form.fields.gramsPerEach}</p>{/if}
				</details>
			</section>
		</div>

		<div class="col">
			<section class="card stock" aria-labelledby="c-stock">
				<h2 id="c-stock">Stock</h2>
				<label>
					On hand now ({unitLabel}) <small>(optional)</small>
					<input name="onHand" inputmode="decimal" bind:value={onHand} />
				</label>
				{#if form?.fields?.onHand}<p role="alert">{form.fields.onHand}</p>{/if}

				<label>
					Cost per {unitLabel} <small>(optional)</small>
					<input name="cost" inputmode="decimal" bind:value={cost} />
				</label>
				{#if form?.fields?.cost}<p role="alert">{form.fields.cost}</p>{/if}

				<label>
					Minimum to keep ({unitLabel}) <small>(optional)</small>
					<input name="minimum" inputmode="decimal" bind:value={minimum} />
				</label>
				{#if form?.fields?.minimum}<p role="alert">{form.fields.minimum}</p>{/if}
			</section>

			<section class="card pkg">
				<h2>Package with this barcode</h2>
				<details bind:open={cardOpen} class="package">
					<summary class="textlink">+ Add a package barcode</summary>
					<BarcodeScanner
						id="new-item-barcode"
						name="barcode"
						label="Barcode"
						bind:this={scanner}
						bind:value={barcode}
						{onscan}
					/>
					{#if form?.fields?.barcode}<p role="alert">{form.fields.barcode}</p>{/if}
					<div class="grid3">
						<label>
							Size
							<input name="packageSize" inputmode="decimal" bind:value={packageSize} />
						</label>
						<label>
							Package unit
							<select
								name="packageUnit"
								value={packageUnit}
								onchange={(e) => (packageUnitChoice = e.currentTarget.value)}
							>
								{#each unitsByDimension(dimension) as u (u)}
									<option value={u}>{UNITS[u].label}</option>
								{/each}
							</select>
						</label>
						<label>
							Label <small>(optional)</small>
							<input
								name="packageLabel"
								autocomplete="off"
								placeholder={`${packageSize} ${packageUnitLabel}`.trim()}
								bind:value={packageLabel}
							/>
						</label>
					</div>
					{#if form?.fields?.packageSize}<p role="alert">{form.fields.packageSize}</p>{/if}
					{#if form?.fields?.packageUnit}<p role="alert">{form.fields.packageUnit}</p>{/if}
					<p class="note">
						Leave the size blank to add the item without the barcode. You'll see a note saying so.
					</p>
				</details>
			</section>
		</div>
	</div>

	<div class="footer">
		<a class="textlink" href="/inventory">Cancel</a>
		<button type="submit">Add item</button>
	</div>
</form>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		text-decoration: none;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}
	.head h1 {
		margin: 0.25rem 0 0.75rem;
	}
	.alt,
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border-radius: 6px;
		font-weight: 600;
		text-decoration: none;
	}
	.alt {
		border: 1px solid var(--border);
		background: var(--accent-soft);
		color: var(--text);
	}
	.btn {
		background: var(--accent);
		color: var(--accent-text);
	}
	.found {
		margin: 0.75rem 0;
		padding: 0.75rem 1rem;
		border: 1px solid var(--badge-3);
		border-radius: 8px;
		background: color-mix(in srgb, var(--badge-3) 14%, var(--bg));
	}
	.found p {
		margin: 0.25rem 0 0.5rem;
	}
	.found-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.note {
		color: var(--text-dim);
	}
	.package > summary,
	.conv summary {
		cursor: pointer;
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	.grid {
		display: flex;
		flex-direction: column;
	}
	/* One column on a phone: the cards sit in the order Item, Stock, Package, Conversions. */
	.col {
		display: contents;
	}
	.item {
		order: 1;
	}
	.stock {
		order: 2;
	}
	.pkg {
		order: 3;
	}
	.conv {
		order: 4;
	}
	@media (min-width: 640px) {
		.grid {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0 1rem;
			align-items: start;
		}
		.col {
			display: block;
			min-width: 0;
		}
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		margin: 0 0 1rem;
		background: var(--bg);
	}
	.card h2 {
		margin: 0 0 0.5rem;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-dim);
	}
	.conv summary h2 {
		margin: 0;
	}
	.card label input:not([type='radio']),
	.card select {
		width: 100%;
	}
	.field {
		margin: 0.75rem 0;
	}
	.grid3 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
		gap: 0.5rem;
	}
	.footer {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 1rem;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
		margin: 0.25rem 0;
	}
	.seg label {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 44px;
		margin: 0;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg label input {
		position: absolute;
		opacity: 0;
		inset: 0;
		width: 100%;
		min-height: 0;
		margin: 0;
	}
	.seg label span {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 5px;
	}
	.seg label:has(input:checked) {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.seg label:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
</style>
