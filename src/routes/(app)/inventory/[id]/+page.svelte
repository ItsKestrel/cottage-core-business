<script lang="ts">
	import { enhance } from '$app/forms';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import MeasureSheet from './MeasureSheet.svelte';
	import { toast } from '../../../../lib/toast.svelte';
	import { UNITS, type Dimension, type UnitId } from '../../../../lib/units';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const dimensions: { id: Dimension; label: string }[] = [
		{ id: 'count', label: 'Count' },
		{ id: 'mass', label: 'Weight' },
		{ id: 'volume', label: 'Volume' }
	];
	const unitsByDimension = (d: Dimension) =>
		(Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === d);

	// A backdated opening, a set cost or a void that re-costed later make sessions and packs.
	$effect(() => {
		if (form && 'recosted' in form && typeof form.recosted === 'string')
			toast.show({ message: form.recosted, tone: 'info' });
	});

	// After a measure change the server leaves its note in a cookie; say it once.
	$effect(() => {
		if (data.measureFlash) toast.show({ message: data.measureFlash, tone: 'info' });
	});

	// The dimension the switch sheet is asking about, while it is open.
	let sheetTo = $state<Dimension | null>(null);
	function pickMeasure(d: Dimension) {
		if (d === data.edit.dimension) return;
		if (data.measureSheet) {
			sheetTo = d;
			return;
		}
		// Nothing recorded yet, so the normal Save switches it.
		editDimension = d;
		editUnit = unitsByDimension(d)[0];
	}

	// Errors show only next to the form that produced them.
	const errs = (action: string) =>
		(form && 'action' in form && form.action === action && 'fields' in form
			? (form.fields as Record<string, string>)
			: {}) as Record<string, string>;

	// Barcode errors show only under the package whose form produced them, and go away once
	// that form is edited again (so a stale "already on ..." never sits beside a new message).
	let dismissed = $state.raw<unknown>(null);
	const barcodeErr = (action: string, packageId?: string) =>
		form === dismissed ||
		(packageId !== undefined &&
			!(
				form &&
				'values' in form &&
				(form.values as Record<string, string>).packageId === packageId
			))
			? {}
			: errs(action);
	const barcodeForms: Record<string, HTMLFormElement> = {};
	const barcodeScanners: Record<string, ReturnType<typeof BarcodeScanner>> = {};

	// Errors from a lot's own form show under that lot.
	const lotErrs = (lotId: string) =>
		form && 'values' in form && (form.values as Record<string, string>).lotId === lotId
			? errs(String((form as { action: string }).action))
			: ({} as Record<string, string>);
	let busy = $state(false);
	const lotEnhance = () => {
		busy = true;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update();
			busy = false;
		};
	};
	const LOCATIONS = [
		{ id: 'pantry', label: 'Pantry' },
		{ id: 'fridge', label: 'Fridge' },
		{ id: 'freezer', label: 'Freezer' }
	];

	// svelte-ignore state_referenced_locally
	let editDimension = $state<Dimension>(data.edit.dimension);
	// svelte-ignore state_referenced_locally
	let editUnit = $state<string>(data.edit.displayUnit);
	const unitLabel = $derived(UNITS[editUnit as UnitId]?.label ?? 'unit');

	// svelte-ignore state_referenced_locally
	let stockUnit = $state<string>(data.edit.displayUnit);
	const stockUnitLabel = $derived(UNITS[stockUnit as UnitId]?.label ?? 'unit');

	// svelte-ignore state_referenced_locally
	let costUnit = $state<string>(data.item.displayUnit);

	// A measure change reloads the same page, so the form follows the item's new measure.
	const measureKey = $derived(`${data.edit.dimension}|${data.edit.displayUnit}`);
	// svelte-ignore state_referenced_locally
	let seenMeasure = measureKey;
	$effect(() => {
		if (measureKey === seenMeasure) return;
		seenMeasure = measureKey;
		editDimension = data.edit.dimension;
		editUnit = data.edit.displayUnit;
		stockUnit = data.edit.displayUnit;
		costUnit = data.item.displayUnit;
	});
	const costShown = $derived(
		data.costPerUnit.find((c) => c.unit === costUnit)?.text ?? data.item.costText
	);
</script>

<svelte:head><title>{data.item.name}</title></svelte:head>

<p><a class="textlink" href="/inventory">Back to Inventory</a></p>
<h1>{data.item.name}</h1>

<section aria-labelledby="summary">
	<h2 id="summary">Summary</h2>
	<p>
		On hand: <strong>{data.item.onHandText}</strong>
		{#if data.item.isNegative}<span class="badge">Below zero</span>{/if}
		{#if data.item.isLow}<span class="badge">Low</span>{/if}
		{#if data.item.archived}<span class="badge">Archived</span>{/if}
	</p>
	{#if data.item.needsCount}<p class="recount">Recount this item</p>{/if}
	<p>Minimum: {data.item.minimumText ?? 'none'}</p>
	<p>Cost: {data.costExplanation}</p>
	<label>
		Cost per
		<select bind:value={costUnit}>
			{#each data.costPerUnit as c (c.unit)}
				<option value={c.unit}>{c.label}</option>
			{/each}
		</select>
	</label>
	<p>{costShown}</p>
	{#if data.costBasis.length && !data.made}
		<details>
			<summary>Purchases in the average</summary>
			<ul>
				{#each data.costBasis as b (b.id)}
					<li>
						{b.date} &middot; {b.type}{#if b.store}
							&middot; {b.store}{/if} &middot; {b.text}
					</li>
				{/each}
			</ul>
		</details>
	{/if}
</section>

{#if data.made}
	<section aria-labelledby="lots">
		<h2 id="lots">Lots</h2>
		{#if data.made.recipeId}
			<p>
				Made by <a class="textlink" href="/recipes/{data.made.recipeId}">{data.made.recipeName}</a>
			</p>
		{/if}
		{#if data.made.lots.length === 0}
			<p>None on hand.</p>
		{:else}
			<ul class="lots">
				{#each data.made.lots as l (l.id)}
					<li id="lot-{l.id}">
						<strong>{l.amountText}</strong> - {l.locationText}, made {l.date}
						{#if l.kit}<span class="badge">Prep kit</span>{/if}
						{#if l.sessionId}
							<a class="textlink" href="/sessions/{l.sessionId}">View make session</a>
						{/if}
						{#each Object.values(lotErrs(l.id)) as msg (msg)}<p role="alert">{msg}</p>{/each}
						<details>
							<summary>Move</summary>
							<form method="post" action="?/moveLot" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<label>
									To
									<select name="to">
										{#each LOCATIONS as loc (loc.id)}
											<option value={loc.id} selected={loc.id === l.location}>{loc.label}</option>
										{/each}
									</select>
								</label>
								<button type="submit" disabled={busy}>Move</button>
							</form>
						</details>
						<details>
							<summary>Count</summary>
							<form method="post" action="?/countLot" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<label>
									How much is left?
									<input name="qty" inputmode="decimal" autocomplete="off" required />
								</label>
								<button type="submit" disabled={busy}>Save count</button>
							</form>
						</details>
						<details>
							<summary>Toss</summary>
							<form method="post" action="?/toss" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<label>
									Why?
									<input name="reason" autocomplete="off" />
								</label>
								<button type="submit" disabled={busy}>Toss</button>
							</form>
						</details>
						<details>
							<summary>Give away</summary>
							<form method="post" action="?/giveAway" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<label>
									Why?
									<input name="reason" autocomplete="off" />
								</label>
								<button type="submit" disabled={busy}>Give away</button>
							</form>
						</details>
						{#if l.kit}
							<form method="post" action="?/returnLot" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<button type="submit" disabled={busy}>Return to stock</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if data.made.closed.length}
			<h3>Closed</h3>
			<ul class="lots">
				{#each data.made.closed as l (l.id)}
					<li id="lot-{l.id}">
						{l.madeText} - {l.status === 'returned' ? 'Returned' : 'Tossed or given away'}, made {l.date}
						{#each Object.values(lotErrs(l.id)) as msg (msg)}<p role="alert">{msg}</p>{/each}
						<details>
							<summary>Undo...</summary>
							<form method="post" action="?/undoClose" use:enhance={lotEnhance}>
								<input type="hidden" name="lotId" value={l.id} />
								<label>
									Reason
									<input name="reason" autocomplete="off" />
								</label>
								<button type="submit" disabled={busy}>Undo</button>
							</form>
						</details>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

{#if !data.made}
	<section aria-labelledby="stock">
		<h2 id="stock">Add stock or set cost</h2>

		<form
			method="post"
			action="?/opening"
			use:enhance
			onreset={() => (stockUnit = data.edit.displayUnit)}
		>
			<h3>Add stock</h3>
			<label>
				Quantity
				<input name="qty" inputmode="decimal" required />
			</label>
			{#if errs('opening').qty}<p role="alert">{errs('opening').qty}</p>{/if}
			<label>
				Unit
				<select
					name="unit"
					onchange={(e) => (stockUnit = (e.currentTarget as HTMLSelectElement).value)}
				>
					{#each data.units as u (u.id)}
						<option value={u.id} selected={u.id === data.edit.displayUnit}>{u.label}</option>
					{/each}
				</select>
			</label>
			{#if errs('opening').unit}<p role="alert">{errs('opening').unit}</p>{/if}
			<label>
				Cost per {stockUnitLabel}
				<input name="cost" inputmode="decimal" required />
			</label>
			{#if errs('opening').cost}<p role="alert">{errs('opening').cost}</p>{/if}
			<label>
				Date <small>(optional, default today)</small>
				<input name="date" type="date" />
			</label>
			{#if errs('opening').occurredAt}<p role="alert">{errs('opening').occurredAt}</p>{/if}
			{#if errs('opening').item}<p role="alert">{errs('opening').item}</p>{/if}
			<button type="submit">Add stock</button>
		</form>

		<form method="post" action="?/setCost" use:enhance>
			<h3>Set cost by hand</h3>
			<label>
				Cost per {data.item.unitLabel}
				<input name="cost" inputmode="decimal" required />
			</label>
			{#if errs('setCost').cost}<p role="alert">{errs('setCost').cost}</p>{/if}
			<button type="submit">Set cost</button>
		</form>
	</section>

	<section aria-labelledby="packages">
		<h2 id="packages">Packages</h2>
		{#if data.packages.length === 0}
			<p>No packages yet.</p>
		{:else}
			<ul>
				{#each data.packages as p (p.id)}
					<li>
						{p.label}
						{#if p.needsSize}
							<strong>Size needed</strong>
						{:else}
							({p.sizeText})
						{/if}
						{#if p.needsSize}
							<form method="post" action="?/packageSize" use:enhance class="inline">
								<input type="hidden" name="packageId" value={p.id} />
								<label>
									Size ({data.item.unitLabel})
									<input name="size" inputmode="decimal" autocomplete="off" required />
								</label>
								{#if errs('packageSize').size && form && 'values' in form && (form.values as Record<string, string>).packageId === p.id}<p
										role="alert"
									>
										{errs('packageSize').size}
									</p>{/if}
								<button type="submit">Save size</button>
							</form>
						{/if}
						<form method="post" action="?/archivePackage" use:enhance class="inline">
							<input type="hidden" name="id" value={p.id} />
							<button type="submit">Archive</button>
						</form>
						{#if p.barcodes.length}
							<ul class="barcodes">
								{#each p.barcodes as b (b.code)}
									<li>
										Barcode {b.text}
										<form method="post" action="?/removeBarcode" use:enhance class="inline">
											<input type="hidden" name="packageId" value={p.id} />
											<input type="hidden" name="code" value={b.code} />
											<button type="submit">Remove</button>
										</form>
									</li>
								{/each}
							</ul>
						{/if}
						<form
							method="post"
							action="?/addBarcode"
							use:enhance={() =>
								async ({ update }) => {
									await update();
									// The answer (added, or an alert) replaces "Adding barcode...".
									barcodeScanners[p.id]?.clearStatus();
								}}
							bind:this={barcodeForms[p.id]}
							oninput={() => (dismissed = form)}
						>
							<input type="hidden" name="packageId" value={p.id} />
							<BarcodeScanner
								bind:this={barcodeScanners[p.id]}
								id="barcode-{p.id}"
								name="barcode"
								label="Add barcode to {p.label}"
								onscan={() => {
									barcodeForms[p.id]?.requestSubmit();
									return { message: 'Adding barcode...' };
								}}
							/>
							{#if barcodeErr('addBarcode', p.id).barcode}<p role="alert">
									{barcodeErr('addBarcode', p.id).barcode}
								</p>{/if}
							{#if barcodeErr('addBarcode', p.id).id}<p role="alert">
									{barcodeErr('addBarcode', p.id).id}
								</p>{/if}
							<button type="submit">Add</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
		<form method="post" action="?/addPackage" use:enhance oninput={() => (dismissed = form)}>
			<label>
				Size
				<input name="size" inputmode="decimal" required />
			</label>
			{#if errs('addPackage').size}<p role="alert">{errs('addPackage').size}</p>{/if}
			<label>
				Unit
				<select name="unit">
					{#each data.units as u (u.id)}
						<option value={u.id} selected={u.id === data.edit.displayUnit}>{u.label}</option>
					{/each}
				</select>
			</label>
			{#if errs('addPackage').unit}<p role="alert">{errs('addPackage').unit}</p>{/if}
			<label>
				Label <small>(optional)</small>
				<input name="label" autocomplete="off" />
			</label>
			<BarcodeScanner
				id="new-package-barcode"
				name="barcode"
				label="Barcode (optional)"
				onscan={() => ({ message: 'Got it - press Add package' })}
			/>
			{#if barcodeErr('addPackage').barcode}<p role="alert">
					{barcodeErr('addPackage').barcode}
				</p>{/if}
			<button type="submit">Add package</button>
		</form>
	</section>
{/if}

<section aria-labelledby="details">
	<h2 id="details">Details</h2>
	<form
		method="post"
		action="?/save"
		use:enhance={() =>
			async ({ update }) => {
				await update({ reset: false });
			}}
	>
		<label>
			Name
			<input name="name" required autocomplete="off" value={data.item.name} />
		</label>
		{#if errs('save').name}<p role="alert">{errs('save').name}</p>{/if}

		{#if !data.made}
			<label>
				Kind
				<select name="kind" value={data.item.kind}>
					<option value="ingredient">Ingredient</option>
					<option value="packaging">Packaging</option>
					<option value="supply">Supply</option>
				</select>
			</label>

			<div class="measure" role="group" aria-labelledby="measured-by">
				<span id="measured-by">Measured by</span>
				{#if data.canChangeMeasure}
					<div class="seg">
						{#each dimensions as d (d.id)}
							<button
								type="button"
								aria-pressed={editDimension === d.id}
								onclick={() => pickMeasure(d.id)}
							>
								{d.label}
							</button>
						{/each}
					</div>
					<input type="hidden" name="dimension" value={editDimension} />
				{:else}
					<input type="hidden" name="dimension" value={data.edit.dimension} />
					<strong>{dimensions.find((d) => d.id === data.edit.dimension)?.label ?? 'Batch'}</strong>
					<small>Made items are measured the way their recipe stage stores them.</small>
				{/if}
			</div>
			{#if errs('save').dimension}<p role="alert">{errs('save').dimension}</p>{/if}

			<label>
				Unit
				<select name="displayUnit" bind:value={editUnit}>
					{#each unitsByDimension(editDimension) as u (u)}
						<option value={u}>{UNITS[u].label}</option>
					{/each}
				</select>
			</label>
			{#if errs('save').displayUnit}<p role="alert">{errs('save').displayUnit}</p>{/if}
		{/if}

		<label>
			Minimum to keep ({unitLabel}) <small>(optional)</small>
			<input name="minimum" inputmode="decimal" value={data.edit.minimum} />
		</label>
		{#if errs('save').minimum}<p role="alert">{errs('save').minimum}</p>{/if}

		<label>
			Category <small>(optional)</small>
			<input
				name="category"
				list="categories"
				autocomplete="off"
				value={data.item.category ?? ''}
			/>
			<datalist id="categories">
				{#each data.categories as c (c)}<option value={c}></option>{/each}
			</datalist>
		</label>

		<label>
			1 cup weighs (g) <small>(optional)</small>
			<input name="gramsPerCup" inputmode="decimal" value={data.edit.gramsPerCup} />
		</label>
		{#if errs('save').gramsPerCup}<p role="alert">{errs('save').gramsPerCup}</p>{/if}
		{#if errs('save').gramsPerMl}<p role="alert">{errs('save').gramsPerMl}</p>{/if}

		<label>
			One weighs (g) <small>(optional)</small>
			<input name="gramsPerEach" inputmode="decimal" value={data.edit.gramsPerEach} />
		</label>
		{#if errs('save').gramsPerEach}<p role="alert">{errs('save').gramsPerEach}</p>{/if}

		<label>
			Purchases averaged for cost <small>(optional)</small>
			<input
				name="costWindow"
				inputmode="numeric"
				placeholder={String(data.edit.defaultWindow)}
				value={data.edit.costWindow}
			/>
			<small>Leave blank to use the business setting ({data.edit.defaultWindow})</small>
		</label>
		{#if errs('save').costWindow}<p role="alert">{errs('save').costWindow}</p>{/if}

		<button type="submit">Save</button>
	</form>
</section>

<section aria-labelledby="history">
	<h2 id="history">History</h2>
	<p>
		<a href={data.showVoided ? '?' : '?voided=1'}>
			{data.showVoided ? 'Hide voided entries' : 'Show voided entries'}
		</a>
	</p>
	{#if errs('void').reason}<p role="alert">{errs('void').reason}</p>{/if}
	{#if errs('void').movement}<p role="alert">{errs('void').movement}</p>{/if}
	{#if data.movements.length === 0}
		<p>Nothing recorded yet.</p>
	{:else}
		<ul>
			{#each data.movements as m (m.id)}
				<li class:voided={m.voided}>
					{m.date} - {m.type}
					{#if m.qtyText}- {m.qtyText}{/if}
					{#if m.costText}- {m.costText}{/if}
					{#if m.note}- {m.note}{/if}
					{#if m.voided}
						<em>(Voided: {m.voidReason})</em>
					{:else if m.expenseId}
						<a class="textlink" href="/expenses/{m.expenseId}">View expense</a>
					{:else if m.sessionId}
						<a class="textlink" href="/sessions/{m.sessionId}">View make session</a>
					{:else if m.packId}
						<a class="textlink" href="/sessions/pack/{m.packId}">View pack</a>
					{:else if m.lotId}
						<a class="textlink" href="#lot-{m.lotId}">View lot</a>
					{:else}
						<details>
							<summary>Void...</summary>
							<form method="post" action="?/void" use:enhance>
								<input type="hidden" name="id" value={m.id} />
								<label>
									Reason
									<input name="reason" required autocomplete="off" />
								</label>
								<button type="submit">Void entry</button>
							</form>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if sheetTo}
	<MeasureSheet
		name={data.item.name}
		from={data.edit.dimension}
		to={sheetTo}
		gramsPerCup={data.edit.gramsPerCup}
		gramsPerEach={data.edit.gramsPerEach}
		onclose={() => (sheetTo = null)}
	/>
{/if}

<section aria-labelledby="archive">
	<h2 id="archive">Archive</h2>
	{#if data.item.archived}
		<form method="post" action="?/restore" use:enhance>
			<button type="submit">Restore item</button>
		</form>
	{:else}
		<form method="post" action="?/archive" use:enhance>
			<button type="submit">Archive item</button>
		</form>
	{/if}
</section>

<style>
	.measure {
		margin: 0.75rem 0;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
		margin: 0.25rem 0;
	}
	.seg button {
		flex: 1;
		min-height: 44px;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.recount {
		margin: 0;
		color: var(--warn);
		font-weight: 600;
	}
</style>
