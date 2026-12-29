<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import CategoryBars from '../../../../lib/components/reports/CategoryBars.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.title}</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Download all expenses CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>{data.title}</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/expenses"
			today={data.today}
			extra={data.extra}
		/>
	</div>

	{#if data.items.length === 0 && data.payees.length === 0}
		<section class="card"><p class="dim">Nothing spent in this category in this period</p></section>
	{/if}

	{#if data.items.length > 0}
		<section class="card">
			<h2>By item <span class="dim">· tap one to open it</span></h2>
			<CategoryBars rows={data.items} />
		</section>
	{/if}

	{#if data.payees.length > 0}
		<section class="card">
			<h2>Other lines</h2>
			{#each data.payees as p (p.payee)}
				<h3 class="sub"><span>{p.payee}</span><span class="n">{p.totalText}</span></h3>
				{#each p.lines as l, i (i)}
					<a class="ln" href={l.href}>
						<span>{l.spentOn}{l.description ? ` · ${l.description}` : ''}</span>
						<span class="n">{l.amountText}</span>
					</a>
				{/each}
			{/each}
		</section>
	{/if}
</div>

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.nav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.end {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.back,
	.nav :global(.csv) {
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
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.card h2 .dim {
		font-weight: 400;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0;
	}
	.sub {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-dim);
		margin: 0.5rem 0 0.15rem;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
		color: var(--text);
		text-decoration: none;
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
</style>
