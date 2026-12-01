<script lang="ts">
	type Hour = { hour: number; label: string; salesCents: number; count: number; readout: string };
	let { hours, title }: { hours: Hour[]; title: string } = $props();

	const max = $derived(Math.max(1, ...hours.map((h) => h.salesCents)));
	// Label every hour when they fit, otherwise every 2nd or 3rd, so a full day never crowds.
	const every = $derived(hours.length > 16 ? 3 : hours.length > 9 ? 2 : 1);
	let active = $state<number | null>(null);
	const shown = $derived(hours.find((h) => h.hour === active)?.readout ?? '');
</script>

<div class="hours" role="group" aria-label={title}>
	<div class="bars">
		{#each hours as h, i (h.hour)}
			<button
				type="button"
				class="col"
				class:on={active === h.hour}
				aria-label={h.readout}
				onmouseenter={() => (active = h.hour)}
				onmouseleave={() => (active = null)}
				onfocus={() => (active = h.hour)}
				onblur={() => (active = null)}
				onclick={() => (active = h.hour)}
			>
				<span class="fill">
					<i style:height="{Math.max(0, (h.salesCents / max) * 100)}%"></i>
				</span>
				<span class="lbl">{i % every === 0 ? h.label : ''}</span>
			</button>
		{/each}
	</div>
	<p class="readout" aria-hidden="true">{shown}</p>
</div>

<style>
	.hours {
		min-width: 0;
	}
	.bars {
		display: flex;
		gap: 2px;
		height: 96px;
	}
	.col {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--text-dim);
		cursor: pointer;
		font: inherit;
	}
	.fill {
		flex: 1;
		display: flex;
		align-items: flex-end;
	}
	i {
		display: block;
		width: 100%;
		border-radius: 3px 3px 0 0;
		background: var(--chart-bar);
		min-height: 2px;
	}
	.col.on i,
	.col:focus-visible i {
		background: var(--accent);
	}
	.col:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.lbl {
		height: 18px;
		font-size: 0.7rem;
		line-height: 18px;
		white-space: nowrap;
		overflow: visible;
		text-align: center;
	}
	.readout {
		margin: 0.25rem 0 0;
		min-height: 1.2rem;
		font-size: 0.85rem;
		color: var(--text);
	}
</style>
