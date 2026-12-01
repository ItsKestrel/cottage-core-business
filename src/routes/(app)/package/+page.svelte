<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from '../../../lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// After a pack: say what was packed, with any warnings. The flash is gone once read.
	onMount(() => {
		const packed = data.packed;
		if (!packed) return;
		toast.show(
			packed.warnings.length
				? { message: packed.message, details: packed.warnings, tone: 'warning' }
				: { message: packed.message, tone: 'info' }
		);
	});
</script>

<svelte:head><title>Package</title></svelte:head>

<div class="package">
	<h1>Package</h1>

	<section aria-labelledby="ready-h">
		<p class="meta" id="ready-h">Unpackaged goods on hand</p>
		{#if data.goods.length === 0}
			<p class="empty">
				Nothing to package right now. <a class="textlink" href="/make">Make something</a>
			</p>
		{:else}
			<ul class="rows">
				{#each data.goods as g (g.itemId)}
					<li>
						<a class="row" href="/package?item={g.itemId}">
							<div>
								<b>{g.amountText}</b>
								{g.name}
								<small>{g.detailText}</small>
							</div>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if data.picked}
		<section aria-labelledby="into-h">
			<h2 id="into-h">Pack into</h2>
			{#if data.picked.products.length === 0}
				<p class="empty">
					No product says what goes in it yet. Set a product's contents on
					<a class="textlink" href="/products">Products</a>.
				</p>
			{:else}
				<ul class="rows">
					{#each data.picked.products as p (p.productId)}
						<li>
							<a class="row" href="/package?item={data.picked.itemId}&product={p.productId}">
								<span>{p.name}</span>
								<span class="upto" class:none={p.upTo === 0}>up to {p.upTo}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}
</div>

<style>
	.package {
		max-width: 40rem;
		overflow-wrap: anywhere;
	}
	h1 {
		font-family: var(--font-recipe);
		margin: 0.1rem 0;
	}
	.meta {
		margin: 0 0 0.75rem;
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	h2 {
		margin: 1.25rem 0 0.5rem;
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.4rem;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		min-height: 44px;
		box-sizing: border-box;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
		text-decoration: none;
	}
	a.row:hover {
		border-color: var(--accent);
	}
	.row b {
		font-size: 1.05rem;
	}
	.row small {
		display: block;
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.upto {
		flex: none;
		font-size: 0.8rem;
		color: var(--badge-3);
	}
	.upto.none {
		color: var(--text-dim);
	}
	.empty {
		color: var(--text-dim);
	}
</style>
