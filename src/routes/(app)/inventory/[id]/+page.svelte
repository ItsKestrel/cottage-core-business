<script lang="ts">
	import Pill from '../../../../lib/components/Pill.svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import SegRadio from '../../../../lib/components/SegRadio.svelte';
	import { withBack } from '../../../../lib/back-link';
	import {
		actionErrors,
		actionValues,
		asItemSheet,
		itemTabHref,
		itemTabs,
		LOT_ACTIONS,
		SHEET_ACTION,
		type ItemTab
	} from '../../../../lib/item-page';
	import { toast } from '../../../../lib/toast.svelte';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import ItemHistory from './ItemHistory.svelte';
	import ItemLots from './ItemLots.svelte';
	import ItemOverview from './ItemOverview.svelte';
	import ItemPackages from './ItemPackages.svelte';
	import ItemVariants from './ItemVariants.svelte';
	import LotSheet from './LotSheet.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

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
	const errs = (action: string) => actionErrors(form, action);
	/** What a failed post typed, so its sheet shows it again (without JavaScript too). */
	const typed = (action: string) => actionValues(form, action);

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

	// Made items: one lot sheet, for the lot a ?sheet=lot&lot= link names or a lot post failed on.
	const isLotAction = (a: unknown) => (LOT_ACTIONS as readonly unknown[]).includes(a);
	/** The lot whose post failed validation, so its sheet reopens (without JavaScript too). */
	const lotWithErrors = () =>
		form && 'action' in form && isLotAction(form.action) && 'values' in form
			? ((form.values as Record<string, string>).lotId ?? null)
			: null;
	const linkedLot = () =>
		asItemSheet(page.url.searchParams.get('sheet')) === 'lot'
			? page.url.searchParams.get('lot')
			: null;
	// svelte-ignore state_referenced_locally
	let lotSheet = $state<string | null>(data.made ? (lotWithErrors() ?? linkedLot()) : null);
	const sheetLot = $derived(data.made?.lots.find((l) => l.id === lotSheet) ?? null);
	// A sheet for a lot that isn't open (closed elsewhere, or undone later) must not stay armed.
	$effect(() => {
		if (data.made && lotSheet && !sheetLot) untrack(() => (lotSheet = null));
	});
	/** A lot's errors from its last failed post, for one action. */
	const lotErrs = (lotId: string, action: string) =>
		form && 'values' in form && (form.values as Record<string, string>).lotId === lotId
			? errs(action)
			: ({} as Record<string, string>);
	const lotTyped = (lotId: string, action: string) =>
		form && 'values' in form && (form.values as Record<string, string>).lotId === lotId
			? typed(action)
			: ({} as Record<string, string>);
	// Each link is handled once: a save that refreshes the page must not reopen the sheet.
	// svelte-ignore state_referenced_locally
	let handledLink = page.url.search;
	$effect(() => {
		const link = page.url.search;
		if (link === handledLink) return;
		handledLink = link;
		const wanted = asBoughtSheet(page.url.searchParams.get('sheet'));
		if (!data.made && wanted) untrack(() => (sheet = wanted));
		const lot = linkedLot();
		if (data.made && lot) untrack(() => (lotSheet = lot));
	});
	$effect(() => {
		const failed = sheetWithErrors();
		if (failed) untrack(() => (sheet = failed));
	});
	$effect(() => {
		const failed = data.made ? lotWithErrors() : null;
		if (failed) untrack(() => (lotSheet = failed));
	});
	/** Opens a sheet in place of following its no-JS `?sheet=` link. */
	const openSheet = (e: MouseEvent, which: BoughtSheet) => {
		e.preventDefault();
		sheet = which;
	};
	const openLot = (e: MouseEvent, lotId: string) => {
		e.preventDefault();
		lotSheet = lotId;
	};
	// Made items: Add what's on hand, opened by a ?sheet=onhand link or reopened by a failed post.
	const onHandFailed = () => Object.keys(errs('onHand')).length > 0;
	const onHandLinked = () => page.url.searchParams.get('sheet') === 'onhand';
	// svelte-ignore state_referenced_locally
	let onHandOpen = $state(!!data.made && (onHandFailed() || onHandLinked()));
	// svelte-ignore state_referenced_locally
	let handledOnHandLink = page.url.search;
	$effect(() => {
		const link = page.url.search;
		if (link === handledOnHandLink) return;
		handledOnHandLink = link;
		if (data.made && onHandLinked()) untrack(() => (onHandOpen = true));
	});
	$effect(() => {
		if (data.made && onHandFailed()) untrack(() => (onHandOpen = true));
	});
	const openOnHand = (e: MouseEvent) => {
		e.preventDefault();
		onHandOpen = true;
	};

	/** Closes the sheet, and takes `sheet` out of the link so a reload doesn't reopen it. */
	const closeSheet = () => {
		sheet = null;
		lotSheet = null;
		onHandOpen = false;
		if (!page.url.searchParams.has('sheet')) return;
		const url = new URL(page.url.href);
		url.searchParams.delete('sheet');
		url.searchParams.delete('lot');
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
	/** A lot post: a success closes the lot sheet, a failure keeps it open with its error. */
	const lotSubmit = (action: string) => track(action, closeSheet);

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

	// Add what's on hand: the cost follows the amount at the recipe's cost until it's typed over.
	// svelte-ignore state_referenced_locally
	const onHandTyped = typed('onHand');
	let onHandQty = $state(onHandTyped.qty ?? '');
	// svelte-ignore state_referenced_locally
	let onHandWhere = $state<string>(onHandTyped.location || data.made?.defaultLocation || 'fridge');
	let onHandDate = $state(onHandTyped.date ?? '');
	let onHandCost = $state(onHandTyped.cost ?? '');
	let onHandCostTyped = $state(!!onHandTyped.cost);
	const prefillCost = () => {
		if (onHandCostTyped) return;
		const per = data.made?.costPerUnitCents;
		const qty = Number(onHandQty);
		onHandCost =
			per != null && onHandQty.trim() !== '' && Number.isFinite(qty) && qty > 0
				? ((qty * per) / 100).toFixed(2)
				: '';
	};
	const LOCATION_OPTIONS = [
		{ value: 'pantry', label: 'Pantry' },
		{ value: 'fridge', label: 'Fridge' },
		{ value: 'freezer', label: 'Freezer' }
	] as const;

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
	});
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
	<Pill tone="muted">{KIND_LABELS[data.item.kind] ?? data.item.kind}</Pill>
	{#if data.item.untracked}<Pill tone="muted">Not tracked</Pill>{/if}
	{#if data.item.archived}<Pill>Archived</Pill>{/if}
	<span class="grow"></span>
	<a class="button alt" href="/inventory/{data.item.id}/edit">Edit</a>
	{#if !data.made}
		<a class="button" href="?sheet=stock" onclick={(e) => openSheet(e, 'stock')}>+ Add stock</a>
	{:else}
		<a class="button" href="?sheet=onhand" onclick={openOnHand}>+ Add what's on hand</a>
	{/if}
</div>
{#if data.made?.recipeId}
	<p class="from">
		From recipe <a class="textlink" href="/recipes/{data.made.recipeId}">
			{data.made.recipeName}
		</a>{#if data.made.stageName}
			&middot; {data.made.stageName} stage{/if}
	</p>
{/if}

<nav class="tabs" aria-label="Item">
	{#each itemTabs(!!data.made) as t (t.id)}
		<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>
			{t.label}
			{#if t.id === 'packages' && needsSize}
				<span class="badge" role="img" aria-label="Needs a size">!</span>
			{/if}
		</a>
	{/each}
</nav>

{#if data.tab === 'history'}
	<ItemHistory movements={data.movements} showVoided={data.showVoided} errors={errs('void')} />
{:else if data.made}
	<ItemLots
		{data}
		busy={pending !== null}
		{lotErrs}
		failedLot={lotWithErrors()}
		onsubmit={lotSubmit}
		onlot={openLot}
	/>
{:else if data.tab === 'packages'}
	<ItemPackages {data} {form} onsheet={openSheet} />
{:else}
	<ItemOverview {data} packagesHref={tabHref('packages')} onsheet={openSheet} />
	{#if data.variants}<ItemVariants {data} {form} />{/if}
{/if}

{#if data.made}
	<Sheet title="Add what's on hand" open={onHandOpen} onclose={closeSheet}>
		<form
			method="post"
			action="?/onHand"
			use:enhance={track('onHand', () => {
				onHandQty = '';
				onHandCost = '';
				onHandCostTyped = false;
				onHandDate = '';
				closeSheet();
			})}
		>
			<p class="dim">For stock made before you started using the app.</p>
			<label>
				Amount ({data.made.amountLabel})
				<input
					name="qty"
					inputmode="decimal"
					required
					autocomplete="off"
					bind:value={onHandQty}
					oninput={prefillCost}
				/>
			</label>
			{#if errs('onHand').qty}<p role="alert">{errs('onHand').qty}</p>{/if}
			<div class="where">
				<span>Where is it?</span>
				<SegRadio
					name="location"
					label="Where is it?"
					options={LOCATION_OPTIONS}
					bind:value={onHandWhere}
				/>
			</div>
			{#if errs('onHand').location}<p role="alert">{errs('onHand').location}</p>{/if}
			<label>
				Made on <small>(optional, default today)</small>
				<input name="date" type="date" bind:value={onHandDate} />
			</label>
			{#if errs('onHand').occurredAt}<p role="alert">{errs('onHand').occurredAt}</p>{/if}
			<label>
				Cost <small>(optional, for the whole amount)</small>
				<input
					name="cost"
					inputmode="decimal"
					autocomplete="off"
					bind:value={onHandCost}
					oninput={() => (onHandCostTyped = onHandCost.trim() !== '')}
				/>
			</label>
			{#if errs('onHand').cost}<p role="alert">{errs('onHand').cost}</p>{/if}
			{#if errs('onHand').item}<p role="alert">{errs('onHand').item}</p>{/if}
			<div class="actions">
				<button type="submit" disabled={pending !== null}>Add</button>
				<button type="button" class="alt" onclick={closeSheet}>Cancel</button>
			</div>
		</form>
	</Sheet>

	{#if sheetLot}
		<LotSheet
			lot={sheetLot}
			busy={pending !== null}
			errs={(action) => lotErrs(sheetLot.id, action)}
			typed={(action) => lotTyped(sheetLot.id, action)}
			onsubmit={lotSubmit}
			onclose={closeSheet}
		/>
	{/if}
{:else}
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
		/* Never wider than the phone: a long tab row scrolls on its own. */
		overflow-x: auto;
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
	.from {
		margin: 0.35rem 0 0;
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	@media (max-width: 640px) {
		.tabs {
			justify-content: space-around;
		}
	}
	.dim {
		color: var(--text-dim);
	}
	.where {
		margin-bottom: 0.75rem;
	}
</style>
