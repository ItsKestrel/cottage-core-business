<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Products</title></svelte:head>

<div class="head">
	<h1>Products</h1>
	<a class="btn primary" href="/products/new">New product</a>
</div>

<nav class="tabs" aria-label="Product list">
	<a href="/products" aria-current={data.archived ? undefined : 'page'}>Products</a>
	<a href="/products?archived=1" aria-current={data.archived ? 'page' : undefined}>Archived</a>
</nav>

{#if data.products.length === 0}
	<p>
		{#if data.archived}
			No archived products.
		{:else}
			No products yet. <a class="textlink" href="/products/new">Add your first product</a>
		{/if}
	</p>
{:else}
	<ul class="products">
		{#each data.products as p (p.id)}
			<li>
				<a href="/products/{p.id}">
					<span class="top">
						<span class="dot" style:background={p.colorHex ?? 'transparent'} aria-hidden="true"
						></span>
						<span class="name">{p.name}</span>
						<span class="price">{p.priceText}</span>
					</span>
					<span class="dim">{p.costText} - {p.marginText}</span>
					<span class="dim">{p.stockText}</span>
					{#if p.costIncomplete || p.lowMargin || p.notForSale}
						<span class="flags">
							{#if p.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
							{#if p.lowMargin}<span class="badge">Low margin</span>{/if}
							{#if p.notForSale}<span class="badge muted">Not for sale</span>{/if}
						</span>
					{/if}
				</a>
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
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border-radius: 6px;
		text-decoration: none;
		font-weight: 600;
	}
	.btn.primary {
		background: var(--accent);
		color: var(--accent-text);
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin: 0.75rem 0 1rem;
		border-bottom: 1px solid var(--border);
	}
	.tabs a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		text-decoration: none;
		color: var(--text-dim);
		font-weight: 700;
		border-bottom: 3px solid transparent;
	}
	.tabs a[aria-current='page'] {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}
	.products {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	.products a {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-height: 44px;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
		color: var(--text);
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.top {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.dot {
		flex: none;
		width: 1rem;
		height: 1rem;
		border-radius: 50%;
		border: 1px solid var(--border);
	}
	.name {
		flex: 1;
		font-weight: 700;
		font-size: 1.1rem;
		color: var(--accent);
	}
	.price {
		font-weight: 600;
	}
	.dim {
		color: var(--text-dim);
	}
	.flags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}
	.badge {
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	.badge.muted {
		border-color: var(--border);
		color: var(--text-dim);
	}
</style>
