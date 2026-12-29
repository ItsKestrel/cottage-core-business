<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';
	import BarcodeScanner from '../../../lib/components/BarcodeScanner.svelte';
	import { BAD_BARCODE } from '../../../lib/barcodes';
	import { transport } from '../../../lib/impl/transport';

	let { data }: PageProps = $props();

	// The scanner needs JavaScript, so its button only exists once the page is running.
	let mounted = $state(false);
	onMount(() => (mounted = true));
	let scanError = $state('');
	let scanner = $state<ReturnType<typeof BarcodeScanner>>();

	function onscan(code: string) {
		void route(code);
		return { message: 'Checking...' };
	}

	async function route(raw: string) {
		scanError = '';
		let target = `/inventory/new?barcode=${encodeURIComponent(raw)}`;
		try {
			const res = await transport.request(
				`/inventory/barcode?code=${encodeURIComponent(raw)}&lookup=0`
			);
			if (res.ok) {
				const body = (await res.json()) as {
					code: string | null;
					known: { itemId: string } | null;
				};
				if (body.code === null) {
					scanner?.clearStatus();
					scanError = BAD_BARCODE;
					return;
				}
				target = body.known
					? `/inventory/${body.known.itemId}`
					: `/inventory/new?barcode=${encodeURIComponent(body.code)}`;
			}
		} catch {
			// A failed lookup still opens Add item with the code.
		}
		await goto(target);
	}

	const tabs = [
		{ kind: null, label: 'All' },
		{ kind: 'ingredient', label: 'Ingredients' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supplies' },
		{ kind: 'made', label: 'Made in-house' }
	];
	const tabHref = (kind: string | null) => {
		const p = new URLSearchParams();
		if (data.q) p.set('q', data.q);
		if (kind) p.set('kind', kind);
		if (data.showUntracked) p.set('untracked', '1');
		const s = p.toString();
		return s ? `?${s}` : '/inventory';
	};
	const archivedHref = () => {
		const p = new URLSearchParams();
		if (data.q) p.set('q', data.q);
		p.set('archived', '1');
		if (data.showUntracked) p.set('untracked', '1');
		return `?${p}`;
	};
	/** The same list with untracked items shown or hidden. */
	const untrackedHref = () => {
		const p = new URLSearchParams();
		if (data.q) p.set('q', data.q);
		if (data.kind) p.set('kind', data.kind);
		if (data.archived) p.set('archived', '1');
		if (!data.showUntracked) p.set('untracked', '1');
		const s = p.toString();
		return s ? `?${s}` : '/inventory';
	};
</script>

<svelte:head><title>Inventory</title></svelte:head>

<div class="head">
	<h1>Inventory</h1>
	<nav class="actions" aria-label="Inventory actions">
		<a class="btn primary" href="/inventory/new">Add item</a>
		{#if mounted}<button type="button" class="btn" onclick={() => scanner?.openCamera()}>
				Scan
			</button>{/if}
		<a class="btn" href="/inventory/count">Count</a>
		<a class="btn" href="/inventory/shopping">Shopping list</a>
		<a class="btn" href="/inventory/import">Import</a>
	</nav>
</div>

{#if mounted}
	<div class="scan"><BarcodeScanner id="inventory-scan" bind:this={scanner} {onscan} /></div>
	{#if scanError}<p role="alert">{scanError}</p>{/if}
{/if}

{#if data.imported}<p role="status">{data.imported}</p>{/if}

<form method="get" class="search" role="search">
	{#if data.kind}<input type="hidden" name="kind" value={data.kind} />{/if}
	{#if data.archived}<input type="hidden" name="archived" value="1" />{/if}
	{#if data.showUntracked}<input type="hidden" name="untracked" value="1" />{/if}
	<input
		type="search"
		name="q"
		value={data.q}
		placeholder="Search name or category"
		aria-label="Search items"
	/>
	<button type="submit">Search</button>
</form>

<nav class="tabs" aria-label="Item kind">
	{#each tabs as t (t.label)}
		<a
			href={tabHref(t.kind)}
			aria-current={!data.archived && data.kind === t.kind ? 'page' : undefined}
		>
			{t.label}
		</a>
	{/each}
	<a href={archivedHref()} aria-current={data.archived ? 'page' : undefined}>Archived</a>
</nav>

{#if data.showUntracked || data.untrackedCount > 0}
	<p class="untracked">
		<a class="textlink" href={untrackedHref()}>
			{data.showUntracked
				? 'Hide untracked items'
				: `Show untracked items (${data.untrackedCount})`}
		</a>
	</p>
{/if}

{#if !data.hasAny}
	<p>
		No items yet. Add your first ingredient or import your cost list.
		<br />
		<a class="textlink" href="/inventory/new">Add item</a> ·
		<a class="textlink" href="/inventory/import">Import</a>
	</p>
{:else if data.items.length === 0}
	<p>{data.archived && !data.q ? 'No archived items.' : 'No items match.'}</p>
{:else}
	<ul class="items">
		{#each data.items as item (item.id)}
			<li class="card">
				<div class="top">
					<a class="name" href="/inventory/{item.id}">{item.name}</a>
					{#if item.isLow}<span class="badge low">Low</span>{/if}
					{#if item.needsCount}<span class="badge low">Recount</span>{/if}
					{#if item.isNegative}<span class="badge neg">Below zero</span>{/if}
					{#if item.untracked}<span class="badge">Not tracked</span>{/if}
					{#if item.archived}<span class="badge">Archived</span>{/if}
				</div>
				{#if item.category}<div class="dim">{item.category}</div>{/if}
				<dl>
					<div>
						<dt>On hand</dt>
						<dd>{item.onHandText}</dd>
					</div>
					<div>
						<dt>Minimum</dt>
						<dd>{item.minimumText ?? '-'}</dd>
					</div>
					<div>
						<dt>Cost</dt>
						<dd>{item.costText}</dd>
					</div>
				</dl>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.scan :global(.scanner label),
	.scan :global(.scanner .row),
	.scan :global(.scanner .status:empty) {
		display: none;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
		background: transparent;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.search {
		display: flex;
		gap: 0.5rem;
		margin: 1rem 0 0.5rem;
	}
	.search input[type='search'] {
		flex: 1;
		min-width: 0;
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin-bottom: 1rem;
	}
	.tabs a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
	}
	.tabs a[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	.card {
		position: relative;
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.75rem 1rem;
		background: var(--surface-alt);
		min-width: 0;
	}
	.card:hover {
		border-color: var(--accent);
	}
	.card:has(.name:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.name {
		font-weight: 700;
		font-size: 1.1rem;
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		overflow-wrap: anywhere;
	}
	/* The name's link covers the whole tile, so a tap anywhere on it opens the item. */
	.name::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	.name:focus-visible {
		outline: none;
	}
	.dim {
		color: var(--text-dim);
	}
	.badge {
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.5rem;
		margin: 0.5rem 0 0;
	}
	dt {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	dd {
		margin: 0;
	}
</style>
