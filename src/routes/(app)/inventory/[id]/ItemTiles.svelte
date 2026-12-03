<script lang="ts">
	import Pill from '../../../../lib/components/Pill.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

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
</script>

<section class="summary" aria-label="Summary">
	<div class="tiles">
		<div class="tile" role="group" aria-label="On hand">
			<div class="l">On hand</div>
			<div class="v">{item.onHandText}</div>
			{#if item.isLow || item.isNegative}
				<div class="s">
					{#if item.isLow}<Pill gap="after">Low</Pill>{/if}
					{#if item.isNegative}<Pill gap="after">Below zero</Pill>{/if}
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
	.recount {
		margin: 0.6rem 0 0;
		font-weight: 600;
	}
	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: 1fr 1fr;
		}
	}
</style>
