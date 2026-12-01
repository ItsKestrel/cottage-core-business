<script lang="ts">
	type Month = {
		month: string;
		label: string;
		short: string;
		cents: number;
		text: string;
		current: boolean;
	};
	let { months }: { months: Month[] } = $props();

	const max = $derived(Math.max(1, ...months.map((m) => m.cents)));
	/** The month last tapped, so a touch screen can read an amount without a hover. */
	let picked = $state<string | null>(null);
	const readout = $derived(months.find((m) => m.month === picked));
</script>

<div class="months" role="group" aria-label="Spent per month">
	{#each months as m (m.month)}
		<button
			type="button"
			class="col"
			title="{m.label}: {m.text}"
			aria-label="{m.label}: {m.text}"
			aria-pressed={picked === m.month}
			onclick={() => (picked = picked === m.month ? null : m.month)}
		>
			<span class="bar" class:cur={m.current} style:height="{(m.cents / max) * 100}%"></span>
		</button>
	{/each}
</div>
<div class="axis" aria-hidden="true">
	{#each months as m (m.month)}<span class:cur={m.current}>{m.short}</span>{/each}
</div>
<p class="read" aria-live="polite">
	{#if readout}<strong>{readout.label}</strong>: {readout.text}{:else}&nbsp;{/if}
</p>
<table class="sr-only">
	<caption>Spent per month</caption>
	<thead><tr><th>Month</th><th>Spent</th></tr></thead>
	<tbody>
		{#each months as m (m.month)}
			<tr><th scope="row">{m.label}</th><td>{m.text}</td></tr>
		{/each}
	</tbody>
</table>

<style>
	.months {
		display: grid;
		grid-template-columns: repeat(12, 1fr);
		gap: 3px;
		height: 90px;
	}
	.col {
		display: flex;
		align-items: flex-end;
		min-width: 0;
		min-height: 44px;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		cursor: pointer;
	}
	.col[aria-pressed='true'] {
		background: var(--accent-soft);
	}
	.bar {
		display: block;
		width: 100%;
		min-height: 2px;
		border-radius: 3px 3px 0 0;
		background: var(--chart-cost);
	}
	.bar.cur {
		background: var(--chart-profit);
	}
	.axis {
		display: grid;
		grid-template-columns: repeat(12, 1fr);
		gap: 3px;
		margin-top: 2px;
		text-align: center;
		font-size: 0.7rem;
		color: var(--text-dim);
	}
	.axis .cur {
		color: var(--text);
		font-weight: 700;
	}
	.read {
		margin: 0.25rem 0 0;
		min-height: 1.2em;
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}
</style>
