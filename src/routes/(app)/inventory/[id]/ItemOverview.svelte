<script lang="ts">
	import ItemTiles from './ItemTiles.svelte';
	import type { PageData } from './$types';

	let {
		data,
		packagesHref,
		onsheet
	}: {
		data: PageData;
		/** The Packages tab, keeping the page's back link. */
		packagesHref: string;
		/** Opens a sheet in place; without JavaScript the links go to `?sheet=` instead. */
		onsheet: (e: MouseEvent, which: 'cost' | 'package') => void;
	} = $props();

	const barcodeCount = (n: number) => `${n} ${n === 1 ? 'barcode' : 'barcodes'}`;
</script>

<ItemTiles {data} />

<div class="cards">
	<section class="card" aria-labelledby="cost-h">
		<h2>
			<span id="cost-h">Cost</span>
			<a class="textlink" href="?sheet=cost" onclick={(e) => onsheet(e, 'cost')}>Set by hand</a>
		</h2>
		<p class="dim">{data.costExplanation}</p>
		{#if data.costBasis.length}
			<ul class="rows">
				{#each data.costBasis as b (b.id)}
					<li>
						<span>
							{b.date} &middot; {b.type}{#if b.store}
								&middot; {b.store}{/if}
						</span>
						<span class="val">{b.text}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="card" aria-labelledby="packages-h">
		<h2>
			<span id="packages-h">Packages</span>
			<a class="textlink" href={packagesHref}>See all</a>
		</h2>
		{#if data.packages.length === 0}
			<p class="dim">No packages yet.</p>
		{:else}
			<ul class="rows">
				{#each data.packages as p (p.id)}
					<li>
						<span>
							{p.label}
							{#if p.needsSize}<span class="pill">Size needed</span>{/if}
						</span>
						<span class="val">{barcodeCount(p.barcodes.length)}</span>
					</li>
				{/each}
			</ul>
		{/if}
		<a class="textlink" href="?sheet=package" onclick={(e) => onsheet(e, 'package')}>
			+ Add package
		</a>
	</section>
</div>

<style>
	.pill {
		margin-left: 0.25rem;
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
		white-space: nowrap;
	}
	.cards {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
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
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.card h2 a {
		font-weight: 600;
	}
	.rows {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.rows li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		border-bottom: 1px solid var(--border);
	}
	.rows li > span:first-child {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.val {
		color: var(--text-dim);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	@media (max-width: 640px) {
		.cards {
			grid-template-columns: 1fr;
		}
	}
</style>
