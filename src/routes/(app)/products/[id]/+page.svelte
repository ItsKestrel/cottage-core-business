<script lang="ts">
	import AppImage from '../../../../lib/components/AppImage.svelte';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import type { PageProps } from './$types';
	import Sheet from '../../../../lib/components/Sheet.svelte';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const stockForm = $derived(form && 'stock' in form ? form : undefined);
	const errs = (which: string) =>
		(stockForm?.stock === which && 'fields' in stockForm ? stockForm.fields : {}) as Record<
			string,
			string
		>;
	const saved = (which: string) => !!(stockForm?.stock === which && 'saved' in stockForm);

	const p = $derived(data.product);
	const tabs = [
		{ id: 'overview', label: 'Overview' },
		{ id: 'stock', label: 'Stock' },
		{ id: 'history', label: 'History' }
	] as const;
	const tabHref = (t: string) =>
		t === 'overview' ? `/products/${p.id}` : `/products/${p.id}?tab=${t}`;

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	// The For sale switch posts as soon as it flips; if the post fails it flips back.
	// svelte-ignore state_referenced_locally
	let forSaleOn = $state(data.product.forSale);
	let forSaleForm = $state<HTMLFormElement>();
	let forSaleBusy = $state(false);
	const forSaleSend: SubmitFunction = () => {
		forSaleBusy = true;
		return async ({ result, update }) => {
			try {
				if (result.type !== 'success') forSaleOn = !forSaleOn;
				await update({ reset: false });
			} finally {
				forSaleBusy = false;
			}
		};
	};

	let voidId = $state<string | null>(null);

	let freezeQty = $state('');
	let thawQty = $state('');
	let addQty = $state('');
	let addCost = $state('');
	let addFrozen = $state(false);
	let addDate = $state('');
	// The count starts from what the app thinks is there.
	// svelte-ignore state_referenced_locally
	let countFresh = $state(data.count.fresh);
	// svelte-ignore state_referenced_locally
	let countFrozen = $state(data.count.frozen);
	/** A quantity typed so far, or 0 while it is blank or not a whole number. */
	const qtyOf = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : 0);
	const freezeN = $derived(qtyOf(freezeQty));
	const thawN = $derived(qtyOf(thawQty));

	type StockSheet = 'freeze' | 'thaw' | 'count' | 'add';
	const SHEET_ACTION = {
		freeze: 'freeze',
		thaw: 'thaw',
		count: 'counted',
		add: 'addStock'
	} as const;
	const asSheet = (v: string | null) =>
		v === 'freeze' || v === 'thaw' || v === 'count' || v === 'add' ? v : null;
	/** A post that failed validation keeps its sheet open, even before the page has hydrated. */
	const sheetWithErrors = () =>
		(Object.keys(SHEET_ACTION) as StockSheet[]).find(
			(k) => Object.keys(errs(SHEET_ACTION[k])).length > 0
		) ?? null;
	let stockSheet = $state<StockSheet | null>(null);
	// svelte-ignore state_referenced_locally
	stockSheet =
		data.tab === 'stock'
			? (sheetWithErrors() ?? asSheet(page.url.searchParams.get('sheet')))
			: null;
	const openSheet = (which: StockSheet) => {
		if (which === 'count') {
			countFresh = data.count.fresh;
			countFrozen = data.count.frozen;
		}
		stockSheet = which;
	};
	// A link to ?sheet=... opens that sheet, and a failed post reopens its own.
	// Each link is handled once: a save that refreshes the page must not reopen the sheet.
	// svelte-ignore state_referenced_locally
	let handledLink = page.url.search;
	$effect(() => {
		const link = page.url.search;
		if (link === handledLink) return;
		handledLink = link;
		const wanted = asSheet(page.url.searchParams.get('sheet'));
		if (data.tab === 'stock' && wanted) untrack(() => openSheet(wanted));
	});
	$effect(() => {
		const failed = sheetWithErrors();
		if (failed) untrack(() => (stockSheet = failed));
	});
	/** The stock form whose post is in flight; its buttons are disabled so a double tap posts once. */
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
</script>

<svelte:head><title>{p.name}</title></svelte:head>

<p><a class="textlink" href="/products">&larr; Products</a></p>
<div class="head">
	{#if p.hasPhoto}
		<AppImage class="thumb" src="/products/{p.id}/photo" alt="" width="48" height="48" />
	{/if}
	<h1>{p.name}</h1>
	{#if p.archived}<span class="pill">Archived</span>{/if}
	<span class="grow"></span>
	<a class="textlink" href="/products/{p.id}/edit">Edit</a>
	{#if data.firstContentItemId}
		<a class="textlink" href="/package?item={data.firstContentItemId}&product={p.id}">Pack</a>
	{/if}
</div>

<nav class="tabs" aria-label="Product">
	{#each tabs as t (t.id)}
		<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>
			{t.label}
			{#if t.id === 'stock' && data.needsCount}
				<span class="badge" role="img" aria-label="Needs a count">!</span>
			{/if}
		</a>
	{/each}
</nav>

{#if data.tab === 'overview'}
	{#if data.needsCount}
		<p class="warning">
			Stock went below zero. Count what you have.
			<a class="textlink" href="?tab=stock&sheet=count">Count</a>
		</p>
	{/if}
	{#if data.photoError}
		<p class="warning" role="status">The photo couldn't be saved - try another from Edit.</p>
	{/if}

	<div class="tiles">
		<div class="tile">
			<div class="l">Price</div>
			<div class="v">{data.priceText}</div>
			{#if p.taxable}<div class="s">taxable</div>{/if}
		</div>
		<div class="tile">
			<div class="l">Cost</div>
			<div class="v">{data.costText ?? '\u2014'}</div>
			{#if data.costIncomplete}<div class="s"><span class="pill">Cost incomplete</span></div>{/if}
		</div>
		<div class="tile hero">
			<div class="l">Gross profit</div>
			<div class="v">{data.marginText ?? '\u2014'}</div>
			{#if data.marginText !== null && (data.marginPercentText || data.lowMargin)}
				<div class="s">
					{data.marginPercentText ?? ''}
					{#if data.lowMargin}<span class="pill">Low margin</span>{/if}
				</div>
			{/if}
		</div>
		<div class="tile">
			<div class="l">On hand</div>
			<div class="v">{data.fresh + data.frozen}</div>
			<div class="s">{data.fresh} fresh &middot; {data.frozen} frozen</div>
		</div>
	</div>
	{#if !data.costText}
		<p class="dim">add contents, or it comes from what you stock</p>
	{/if}

	<div class="cards">
		<section class="card" aria-labelledby="contents-h">
			<h2 id="contents-h">
				What's in it
				<a class="textlink" href="/products/{p.id}/edit">Edit</a>
			</h2>
			{#if data.contents.length === 0}
				<p class="dim">
					Nothing yet - <a class="textlink" href="/products/{p.id}/edit">add what goes in it</a>
				</p>
			{:else}
				<ul class="contents">
					{#each data.contents as c, i (i)}
						<li><span>{c.text}</span><span class="cost">{c.costText}</span></li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="card" aria-labelledby="selling-h">
			<h2 id="selling-h">Selling</h2>
			<form
				method="post"
				action="?/forSale"
				bind:this={forSaleForm}
				use:enhance={forSaleSend}
				class="row"
			>
				<label for="for-sale">For sale</label>
				<input
					id="for-sale"
					class="switch"
					type="checkbox"
					role="switch"
					name="forSale"
					aria-checked={forSaleOn}
					bind:checked={forSaleOn}
					disabled={forSaleBusy}
					onchange={() => forSaleForm?.requestSubmit()}
				/>
				{#if !hydrated}<button type="submit" class="alt">Save</button>{/if}
			</form>
			<div class="row">
				<span>Colour on Checkout</span>
				<span class="val">
					{#if data.colorName}
						<span class="swatch" style:background={p.color}></span>{data.colorName}
					{:else}None{/if}
				</span>
			</div>
			{#if data.held > 0}
				<div class="row"><span>Held for orders</span><span class="val">{data.held}</span></div>
			{/if}
		</section>
	</div>
{:else if data.tab === 'history'}
	{#if saved('voidMove')}<p role="status">Entry voided.</p>{/if}
	{#if data.stock.history.length === 0}
		<p class="dim">Nothing yet.</p>
	{:else}
		<ul class="history">
			{#each data.stock.history as h (h.id)}
				<li>
					<span>{h.text}</span>
					{#if h.voidable}
						<button type="button" class="alt" onclick={() => (voidId = h.id)}>Void</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<Sheet title="Void this entry?" open={voidId !== null} onclose={() => (voidId = null)}>
		<form
			method="post"
			action="?tab=history&/voidMove"
			use:enhance={track('voidMove', () => (voidId = null))}
		>
			<input type="hidden" name="id" value={voidId ?? ''} />
			<label>
				Reason
				<input name="reason" required autocomplete="off" />
			</label>
			{#if errs('voidMove').reason}<p role="alert">{errs('voidMove').reason}</p>{/if}
			{#if errs('voidMove').movement}<p role="alert">{errs('voidMove').movement}</p>{/if}
			<button type="submit" disabled={pending !== null}>Void entry</button>
			<button type="button" class="alt" onclick={() => (voidId = null)}>Cancel</button>
		</form>
	</Sheet>
{:else}
	<div class="tiles stock-tiles">
		<div class="tile">
			<div class="l">Fresh</div>
			<div class="v">{data.fresh}</div>
		</div>
		<div class="tile">
			<div class="l">Frozen</div>
			<div class="v">{data.frozen}</div>
		</div>
		{#if data.held > 0}
			<div class="tile">
				<div class="l">Held</div>
				<div class="v">{data.held}</div>
			</div>
		{/if}
	</div>
	{#if data.needsCount}
		<p class="warning"><span class="badge">Needs a count</span> Stock went below zero.</p>
	{/if}
	{#if saved('freeze')}<p role="status">Frozen.</p>{/if}
	{#if saved('thaw')}<p role="status">Thawed.</p>{/if}
	{#if saved('addStock')}<p role="status">Stock added.</p>{/if}
	{#if saved('counted')}<p role="status">Counted.</p>{/if}
	<div class="actions">
		{#if data.firstContentItemId}
			<a class="button" href="/package?item={data.firstContentItemId}&product={p.id}">Pack more</a>
		{/if}
		<button type="button" onclick={() => openSheet('freeze')}>Freeze</button>
		<button type="button" onclick={() => openSheet('thaw')}>Thaw</button>
		<button type="button" onclick={() => openSheet('count')}>Count</button>
		<button type="button" onclick={() => openSheet('add')}>Add by hand</button>
	</div>

	<Sheet title="Freeze" open={stockSheet === 'freeze'} onclose={() => (stockSheet = null)}>
		<form
			method="post"
			action="?tab=stock&/freeze"
			use:enhance={track('freeze', () => {
				freezeQty = '';
				stockSheet = null;
			})}
		>
			<label>
				How many?
				<input name="qty" inputmode="numeric" required autocomplete="off" bind:value={freezeQty} />
			</label>
			{#if errs('freeze').qty}<p role="alert">{errs('freeze').qty}</p>{/if}
			<p class="dim">
				{data.fresh} fresh &rarr; {data.fresh - freezeN} fresh, {data.frozen} frozen &rarr; {data.frozen +
					freezeN} frozen
			</p>
			<button type="submit" disabled={pending !== null}>
				{freezeN ? `Freeze ${freezeN}` : 'Freeze'}
			</button>
			<button type="button" class="alt" onclick={() => (stockSheet = null)}>Cancel</button>
		</form>
	</Sheet>

	<Sheet title="Thaw" open={stockSheet === 'thaw'} onclose={() => (stockSheet = null)}>
		<form
			method="post"
			action="?tab=stock&/thaw"
			use:enhance={track('thaw', () => {
				thawQty = '';
				stockSheet = null;
			})}
		>
			<label>
				How many?
				<input name="qty" inputmode="numeric" required autocomplete="off" bind:value={thawQty} />
			</label>
			{#if errs('thaw').qty}<p role="alert">{errs('thaw').qty}</p>{/if}
			<p class="dim">
				{data.fresh} fresh &rarr; {data.fresh + thawN} fresh, {data.frozen} frozen &rarr; {data.frozen -
					thawN} frozen
			</p>
			<button type="submit" disabled={pending !== null}>
				{thawN ? `Thaw ${thawN}` : 'Thaw'}
			</button>
			<button type="button" class="alt" onclick={() => (stockSheet = null)}>Cancel</button>
		</form>
	</Sheet>

	<Sheet title="Count" open={stockSheet === 'count'} onclose={() => (stockSheet = null)}>
		<form
			method="post"
			action="?tab=stock&/counted"
			use:enhance={track('counted', () => {
				countFresh = data.count.fresh;
				countFrozen = data.count.frozen;
				stockSheet = null;
			})}
		>
			{#if data.needsCount}
				<p class="warning">Stock went below zero. Count what you have.</p>
			{/if}
			<div class="pair">
				<label>
					Fresh
					<input name="fresh" inputmode="numeric" required bind:value={countFresh} />
				</label>
				<label>
					Frozen
					<input name="frozen" inputmode="numeric" required bind:value={countFrozen} />
				</label>
			</div>
			{#if errs('counted').fresh}<p role="alert">{errs('counted').fresh}</p>{/if}
			{#if errs('counted').frozen}<p role="alert">{errs('counted').frozen}</p>{/if}
			<button type="submit" disabled={pending !== null}>Counted</button>
			<button type="button" class="alt" onclick={() => (stockSheet = null)}>Cancel</button>
		</form>
	</Sheet>

	<Sheet title="Add stock by hand" open={stockSheet === 'add'} onclose={() => (stockSheet = null)}>
		<form
			method="post"
			action="?tab=stock&/addStock"
			use:enhance={track('addStock', () => {
				addQty = '';
				addCost = '';
				addFrozen = false;
				addDate = '';
				stockSheet = null;
			})}
		>
			<label>
				Quantity
				<input name="qty" inputmode="numeric" required bind:value={addQty} />
			</label>
			{#if errs('addStock').qty}<p role="alert">{errs('addStock').qty}</p>{/if}
			<label>
				Cost each
				<input name="cost" inputmode="decimal" bind:value={addCost} />
			</label>
			{#if errs('addStock').unitCost}<p role="alert">{errs('addStock').unitCost}</p>{/if}
			<label class="check">
				<input name="frozen" type="checkbox" bind:checked={addFrozen} />
				Frozen
			</label>
			<label>
				Date <small>(optional, default today)</small>
				<input name="date" type="date" bind:value={addDate} />
			</label>
			{#if errs('addStock').occurredAt}<p role="alert">{errs('addStock').occurredAt}</p>{/if}
			{#if errs('addStock').product}<p role="alert">{errs('addStock').product}</p>{/if}
			<button type="submit" disabled={pending !== null}>Add stock</button>
			<button type="button" class="alt" onclick={() => (stockSheet = null)}>Cancel</button>
		</form>
	</Sheet>
{/if}

<style>
	.stock-tiles {
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0.75rem 0;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: 0 1rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
	}
	.history {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.history li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: 44px;
		border-bottom: 1px solid var(--border);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
	}
	.head h1 {
		margin: 0;
	}
	.grow {
		flex: 1;
	}
	.head :global(.thumb) {
		width: 48px;
		height: 48px;
		border-radius: 8px;
		object-fit: cover;
	}
	.pill {
		margin-left: 0.25rem;
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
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
	.tiles {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 0.6rem;
	}
	.tile {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		background: var(--bg);
	}
	.tile .l,
	.tile .s {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.tile .v {
		font-size: 1.4rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.tile.hero {
		background: var(--accent-soft);
		border-color: var(--accent);
	}
	.tile.hero .v {
		color: var(--accent);
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.cards {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
		margin-top: 0.75rem;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card h2 {
		display: flex;
		justify-content: space-between;
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.contents {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.contents li,
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
	}
	.cost,
	.val {
		color: var(--text-dim);
		font-variant-numeric: tabular-nums;
	}
	.swatch {
		display: inline-block;
		width: 0.9rem;
		height: 0.9rem;
		margin-right: 0.35rem;
		border-radius: 50%;
		vertical-align: middle;
	}
	.switch {
		appearance: none;
		flex: none;
		width: 3rem;
		height: 1.75rem;
		margin: 0;
		border-radius: 999px;
		background: var(--border);
		position: relative;
		cursor: pointer;
	}
	.switch::after {
		content: '';
		position: absolute;
		top: 0.2rem;
		left: 0.2rem;
		width: 1.35rem;
		height: 1.35rem;
		border-radius: 50%;
		background: var(--bg);
		transition: transform 0.15s;
	}
	.switch:checked {
		background: var(--accent);
	}
	.switch:checked::after {
		transform: translateX(1.25rem);
	}
	.switch:disabled {
		opacity: 0.6;
	}
	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: 1fr 1fr;
		}
		.cards {
			grid-template-columns: 1fr;
		}
		.tabs {
			justify-content: space-around;
		}
	}
</style>
