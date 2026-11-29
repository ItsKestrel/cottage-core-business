<script lang="ts">
	import PeriodBar from '../PeriodBar.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Export CSV</title></svelte:head>

<div class="page">
	<a class="back" href={data.backHref}>← Reports</a>
	<div class="top">
		<h1>Export CSV</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/export"
			today={data.today}
		/>
	</div>

	<p class="dim">
		One file per kind, for {data.period.label}. Voided rows are included and marked, so corrections
		show; totals leave them out.
	</p>

	<div class="downloads">
		{#each data.downloads as d (d.kind)}
			<a class="btn" href={d.href} download>{d.label}</a>
		{/each}
	</div>
</div>

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		justify-content: space-between;
	}
	h1 {
		font-size: 1.2rem;
		margin: 0;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0;
	}
	.downloads {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.btn {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.75rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
		color: var(--text);
		text-decoration: none;
	}
</style>
