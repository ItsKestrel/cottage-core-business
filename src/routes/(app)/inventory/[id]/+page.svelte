<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import { toast } from '../../../../lib/toast.svelte';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// A backdated opening, a set cost or a void that re-costed later make sessions and packs.
	$effect(() => {
		if (form && 'recosted' in form && typeof form.recosted === 'string')
			toast.show({ message: form.recosted, tone: 'info' });
	});

	// After a measure change the server leaves its note in a cookie; say it once.
	$effect(() => {
		if (data.measureFlash) toast.show({ message: data.measureFlash, tone: 'info' });
	});

	// After a save: say so once, then drop ?saved=1 so a reload doesn't repeat it.
	onMount(() => {
		if (!page.url.searchParams.has('saved')) return;
		toast.show({ message: 'Saved', tone: 'info' });
		const url = new URL(page.url.href);
		url.searchParams.delete('saved');
		goto(url, { state: page.state, shallow: true, replace: true });
	});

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
		stockUnit = data.edit.displayUnit;
		costUnit = data.item.displayUnit;
	});
	const costShown = $derived(
		data.costPerUnit.find((c) => c.unit === costUnit)?.text ?? data.item.costText
	);
</script>

<svelte:head><title>{data.item.name}</title></svelte:head>

<p><a class="textlink" href="/inventory">Back to Inventory</a></p>
<div class="head">
	<h1>{data.item.name}</h1>
	<a class="edit" href="/inventory/{data.item.id}/edit">Edit</a>
</div>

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

<style>
	.head {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.head h1 {
		margin: 0;
	}
	.edit {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text);
		font-weight: 600;
		text-decoration: none;
	}
	.recount {
		margin: 0;
		color: var(--warn);
		font-weight: 600;
	}
</style>
