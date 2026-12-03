<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import { withBack } from '../../../../lib/back-link';
	import {
		SHEET_ACTION,
		asItemSheet,
		itemTabHref,
		itemTabs,
		type ItemTab
	} from '../../../../lib/item-page';
	import { toast } from '../../../../lib/toast.svelte';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import ItemHistory from './ItemHistory.svelte';
	import ItemOverview from './ItemOverview.svelte';
	import ItemPackages from './ItemPackages.svelte';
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
	/** What a failed post typed, so its sheet shows it again (without JavaScript too). */
	const typed = (action: string) =>
		(form && 'action' in form && form.action === action && 'values' in form
			? (form.values as Record<string, string>)
			: {}) as Record<string, string>;

	const KIND_LABELS: Record<string, string> = {
		ingredient: 'Ingredient',
		packaging: 'Packaging',
		supply: 'Supply',
		made: 'Made'
	};

	// A back param given to the page stays on its tab links.
	const keepBack = (href: string) => (data.back ? withBack(href, data.back) : href);
	const tabHref = (t: ItemTab) => keepBack(itemTabHref(data.item.id, t, !!data.made));
	const needsSize = $derived(data.packages.some((p) => p.needsSize));

	// Sheets: a link to ?sheet=... opens one, and a failed post reopens its own.
	type BoughtSheet = keyof typeof SHEET_ACTION;
	const asBoughtSheet = (raw: string | null): BoughtSheet | null => {
		const s = asItemSheet(raw);
		return s === 'lot' ? null : s;
	};
	/** A post that failed validation keeps its sheet open, even before the page has hydrated. */
	const sheetWithErrors = () =>
		(Object.keys(SHEET_ACTION) as BoughtSheet[]).find(
			(k) => Object.keys(errs(SHEET_ACTION[k])).length > 0
		) ?? null;
	let sheet = $state<BoughtSheet | null>(null);
	// svelte-ignore state_referenced_locally
	sheet = data.made
		? null
		: (sheetWithErrors() ?? asBoughtSheet(page.url.searchParams.get('sheet')));
	// Each link is handled once: a save that refreshes the page must not reopen the sheet.
	// svelte-ignore state_referenced_locally
	let handledLink = page.url.search;
	$effect(() => {
		const link = page.url.search;
		if (link === handledLink) return;
		handledLink = link;
		const wanted = asBoughtSheet(page.url.searchParams.get('sheet'));
		if (!data.made && wanted) untrack(() => (sheet = wanted));
	});
	$effect(() => {
		const failed = sheetWithErrors();
		if (failed) untrack(() => (sheet = failed));
	});
	/** Opens a sheet in place of following its no-JS `?sheet=` link. */
	const openSheet = (e: MouseEvent, which: BoughtSheet) => {
		e.preventDefault();
		sheet = which;
	};
	/** Closes the sheet, and takes `sheet` out of the link so a reload doesn't reopen it. */
	const closeSheet = () => {
		sheet = null;
		if (!page.url.searchParams.has('sheet')) return;
		const url = new URL(page.url.href);
		url.searchParams.delete('sheet');
		goto(url, { state: page.state, shallow: true, replace: true });
	};

	/** The sheet form whose post is in flight; its buttons are disabled so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track =
		(name: string, done?: () => void): SubmitFunction =>
		() => {
			pending = name;
			return async ({ update, result }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') done?.();
				} finally {
					pending = null;
				}
			};
		};

	// Add stock: today's opening form, its values kept through a failed post.
	// svelte-ignore state_referenced_locally
	const openingTyped = typed('opening');
	let stockQty = $state(openingTyped.qty ?? '');
	// svelte-ignore state_referenced_locally
	let stockUnit = $state<string>(openingTyped.unit || data.item.displayUnit);
	let stockCost = $state(openingTyped.cost ?? '');
	let stockDate = $state(openingTyped.date ?? '');
	const stockUnitLabel = $derived(UNITS[stockUnit as UnitId]?.label ?? 'unit');

	// svelte-ignore state_referenced_locally
	let costValue = $state(typed('setCost').cost ?? '');

	// svelte-ignore state_referenced_locally
	const packageTyped = typed('addPackage');
	let packageSize = $state(packageTyped.size ?? '');
	// svelte-ignore state_referenced_locally
	let packageUnit = $state<string>(packageTyped.unit || data.item.displayUnit);
	let packageLabel = $state(packageTyped.label ?? '');
	let packageBarcode = $state(packageTyped.barcode ?? '');
	// A barcode error goes away once the form is edited again.
	let dismissed = $state.raw<unknown>(null);
	const barcodeErr = $derived(form === dismissed ? undefined : errs('addPackage').barcode);

	// Another item, or a new measure, starts the unit pickers on the item's own unit.
	const measureKey = $derived(`${data.item.id}|${data.item.displayUnit}`);
	// svelte-ignore state_referenced_locally
	let seenMeasure = measureKey;
	$effect(() => {
		if (measureKey === seenMeasure) return;
		seenMeasure = measureKey;
		stockUnit = data.item.displayUnit;
		packageUnit = data.item.displayUnit;
		costUnit = data.item.displayUnit;
	});

	// Made items keep today's layout until their own redesign.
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
	let costUnit = $state<string>(data.item.displayUnit);
	const costShown = $derived(
		data.costPerUnit.find((c) => c.unit === costUnit)?.text ?? data.item.costText
	);
</script>

<svelte:head><title>{data.item.name}</title></svelte:head>

<p>
	<a
		class="textlink"
		href={data.back ?? '/inventory'}
		aria-label={data.back ? undefined : 'Back to Inventory'}
	>
		&larr; {data.back ? 'Back' : 'Inventory'}
	</a>
</p>
<div class="head">
	<h1>{data.item.name}</h1>
	<span class="pill kind">{KIND_LABELS[data.item.kind] ?? data.item.kind}</span>
	{#if data.item.archived}<span class="pill">Archived</span>{/if}
	<span class="grow"></span>
	<a class="button alt" href="/inventory/{data.item.id}/edit">Edit</a>
	{#if !data.made}
		<a class="button" href="?sheet=stock" onclick={(e) => openSheet(e, 'stock')}>+ Add stock</a>
	{/if}
</div>

{#if data.made}
	<section aria-labelledby="summary">
		<h2 id="summary">Summary</h2>
		<p>
			On hand: <strong>{data.item.onHandText}</strong>
			{#if data.item.isNegative}<span class="badge">Below zero</span>{/if}
			{#if data.item.isLow}<span class="badge">Low</span>{/if}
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
	</section>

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

	<section aria-labelledby="history">
		<h2 id="history">History</h2>
		<ItemHistory movements={data.movements} showVoided={data.showVoided} errors={errs('void')} />
	</section>
{:else}
	<nav class="tabs" aria-label="Item">
		{#each itemTabs(false) as t (t.id)}
			<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>
				{t.label}
				{#if t.id === 'packages' && needsSize}
					<span class="badge" role="img" aria-label="Needs a size">!</span>
				{/if}
			</a>
		{/each}
	</nav>

	{#if data.tab === 'packages'}
		<ItemPackages {data} {form} onsheet={openSheet} />
	{:else if data.tab === 'history'}
		<ItemHistory movements={data.movements} showVoided={data.showVoided} errors={errs('void')} />
	{:else}
		<ItemOverview {data} packagesHref={tabHref('packages')} onsheet={openSheet} />
	{/if}

	<Sheet title="Add stock" open={sheet === 'stock'} onclose={closeSheet}>
		<form
			method="post"
			action="?/opening"
			use:enhance={track('opening', () => {
				stockQty = '';
				stockCost = '';
				stockDate = '';
				stockUnit = data.item.displayUnit;
				closeSheet();
			})}
		>
			<label>
				Quantity
				<input name="qty" inputmode="decimal" required autocomplete="off" bind:value={stockQty} />
			</label>
			{#if errs('opening').qty}<p role="alert">{errs('opening').qty}</p>{/if}
			<label>
				Unit
				<!-- Not bound: the form posts whatever the select holds, as today's form did. -->
				<select
					name="unit"
					onchange={(e) => (stockUnit = (e.currentTarget as HTMLSelectElement).value)}
				>
					{#each data.units as u (u.id)}
						<option value={u.id} selected={u.id === stockUnit}>{u.label}</option>
					{/each}
				</select>
			</label>
			{#if errs('opening').unit}<p role="alert">{errs('opening').unit}</p>{/if}
			<label>
				Cost per {stockUnitLabel}
				<input name="cost" inputmode="decimal" required autocomplete="off" bind:value={stockCost} />
			</label>
			{#if errs('opening').cost}<p role="alert">{errs('opening').cost}</p>{/if}
			<label>
				Date <small>(optional, default today)</small>
				<input name="date" type="date" bind:value={stockDate} />
			</label>
			{#if errs('opening').occurredAt}<p role="alert">{errs('opening').occurredAt}</p>{/if}
			{#if errs('opening').item}<p role="alert">{errs('opening').item}</p>{/if}
			<div class="actions">
				<button type="submit" disabled={pending !== null}>Add stock</button>
				<button type="button" class="alt" onclick={closeSheet}>Cancel</button>
			</div>
		</form>
	</Sheet>

	<Sheet title="Set cost by hand" open={sheet === 'cost'} onclose={closeSheet}>
		<form
			method="post"
			action="?/setCost"
			use:enhance={track('setCost', () => {
				costValue = '';
				closeSheet();
			})}
		>
			<label>
				Cost per {data.item.unitLabel}
				<input name="cost" inputmode="decimal" required autocomplete="off" bind:value={costValue} />
			</label>
			{#if errs('setCost').cost}<p role="alert">{errs('setCost').cost}</p>{/if}
			<div class="actions">
				<button type="submit" disabled={pending !== null}>Set cost</button>
				<button type="button" class="alt" onclick={closeSheet}>Cancel</button>
			</div>
		</form>
	</Sheet>

	<Sheet title="Add package" open={sheet === 'package'} onclose={closeSheet}>
		<form
			method="post"
			action="?tab=packages&/addPackage"
			use:enhance={track('addPackage', () => {
				packageSize = '';
				packageLabel = '';
				packageBarcode = '';
				packageUnit = data.item.displayUnit;
				closeSheet();
			})}
			oninput={() => (dismissed = form)}
		>
			<label>
				Size
				<input
					name="size"
					inputmode="decimal"
					required
					autocomplete="off"
					bind:value={packageSize}
				/>
			</label>
			{#if errs('addPackage').size}<p role="alert">{errs('addPackage').size}</p>{/if}
			<label>
				Unit
				<select name="unit" bind:value={packageUnit}>
					{#each data.units as u (u.id)}
						<option value={u.id}>{u.label}</option>
					{/each}
				</select>
			</label>
			{#if errs('addPackage').unit}<p role="alert">{errs('addPackage').unit}</p>{/if}
			<label>
				Label <small>(optional)</small>
				<input name="label" autocomplete="off" bind:value={packageLabel} />
			</label>
			<BarcodeScanner
				id="new-package-barcode"
				name="barcode"
				label="Barcode (optional)"
				bind:value={packageBarcode}
				onscan={() => ({ message: 'Got it - press Add package' })}
			/>
			{#if barcodeErr}<p role="alert">{barcodeErr}</p>{/if}
			{#if errs('addPackage').item}<p role="alert">{errs('addPackage').item}</p>{/if}
			<div class="actions">
				<button type="submit" disabled={pending !== null}>Add package</button>
				<button type="button" class="alt" onclick={closeSheet}>Cancel</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
	}
	.head h1 {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.grow {
		flex: 1;
	}
	.pill {
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	.pill.kind {
		border-color: var(--border);
		color: var(--text-dim);
	}
	.button {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border-radius: 6px;
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 600;
		text-decoration: none;
	}
	.alt {
		border: 1px solid var(--border);
		background: var(--surface-alt);
		color: var(--text);
	}
	.tabs {
		display: flex;
		gap: 0.25rem;
		margin: 0.75rem 0 1rem;
		border-bottom: 1px solid var(--border);
	}
	.tabs a {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		color: var(--text-dim);
		font-weight: 700;
		text-decoration: none;
		border-bottom: 3px solid transparent;
	}
	.tabs a[aria-current='page'] {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}
	.badge {
		margin-left: 0.35rem;
		padding: 0.05rem 0.45rem;
		border-radius: 999px;
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 0.75rem;
		font-weight: 800;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.recount {
		margin: 0;
		color: var(--warn);
		font-weight: 600;
	}
	@media (max-width: 640px) {
		.tabs {
			justify-content: space-around;
		}
	}
</style>
