<script lang="ts">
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

	const item = $derived(data.item);

	// svelte-ignore state_referenced_locally
	let costUnit = $state<string>(data.item.displayUnit);
	// Another item, or a new measure, starts the picker on its own unit.
	const measureKey = $derived(`${data.item.id}|${data.item.displayUnit}`);
	// svelte-ignore state_referenced_locally
	let seenMeasure = measureKey;
	$effect(() => {
		if (measureKey === seenMeasure) return;
		seenMeasure = measureKey;
		costUnit = data.item.displayUnit;
	});
	const costShown = $derived(
		data.costPerUnit.find((c) => c.unit === costUnit)?.text ?? item.costText
	);
	const barcodeCount = (n: number) => `${n} ${n === 1 ? 'barcode' : 'barcodes'}`;
</script>

<section class="summary" aria-label="Summary">
	<div class="tiles">
		<div class="tile" role="group" aria-label="On hand">
			<div class="l">On hand</div>
			<div class="v">{item.onHandText}</div>
			{#if item.isLow || item.isNegative}
				<div class="s">
					{#if item.isLow}<span class="pill">Low</span>{/if}
					{#if item.isNegative}<span class="pill">Below zero</span>{/if}
				</div>
			{/if}
		</div>
		<div class="tile" role="group" aria-label="Minimum">
			<div class="l">Minimum</div>
			<div class="v">{item.minimumText ?? 'None'}</div>
		</div>
		<div class="tile" role="group" aria-label="Cost">
			<div class="l">Cost</div>
			<div class="v">{costShown}</div>
			<div class="s">
				<label class="per">
					per
					<select bind:value={costUnit} aria-label="Cost per">
						{#each data.costPerUnit as c (c.unit)}
							<option value={c.unit}>{c.label}</option>
						{/each}
					</select>
				</label>
			</div>
		</div>
	</div>
	{#if item.needsCount}<p class="warning recount">Recount this item</p>{/if}
</section>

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
	.summary {
		margin-bottom: 0.75rem;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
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
		overflow-wrap: anywhere;
	}
	.per {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0.25rem 0 0;
	}
	.per select {
		min-width: 0;
	}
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
	.tile .pill {
		margin-left: 0;
		margin-right: 0.25rem;
	}
	.recount {
		margin: 0.6rem 0 0;
		font-weight: 600;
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
		.tiles {
			grid-template-columns: 1fr 1fr;
		}
		.cards {
			grid-template-columns: 1fr;
		}
	}
</style>
