<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Sales tax</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Download CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Sales tax</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/tax"
			today={data.today}
		/>
	</div>

	{#if data.showOnlyOff}
		<p class="dim">Sales tax is off in Settings.</p>
	{:else}
		<p class="dim">
			For information only, not tax advice. Tax is counted when the money came in: on the sale date,
			and for orders as each payment's share on the day it was paid.
		</p>

		<section class="card">
			<h2>Tax collected</h2>
			<strong class="big">{data.taxText}</strong>
			<span class="dim">on {data.salesText} of sales before tax</span>
		</section>

		<section class="card">
			<h2>By source</h2>
			{#if data.bySource.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<div class="scroll">
					<table>
						<thead>
							<tr>
								<th>Source</th>
								<th class="n">Sales before tax</th>
								<th class="n">Tax</th>
							</tr>
						</thead>
						<tbody>
							{#each data.bySource as b (b.key)}
								<tr>
									<td>
										{#if b.href}<a href={b.href}>{b.label}</a>{:else}{b.label}{/if}
									</td>
									<td class="n">{b.salesText}</td>
									<td class="n">{b.taxText}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/if}

	<p class="dim">Discounts given: {data.discountText}</p>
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
	h2 {
		font-size: 0.95rem;
		margin: 0 0 0.4rem;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.big {
		display: block;
		font-size: 1.15rem;
		font-variant-numeric: tabular-nums;
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th {
		text-align: left;
		font-size: 0.8rem;
		color: var(--text-dim);
		font-weight: 600;
	}
	th,
	td {
		padding: 0.5rem 0.4rem;
		border-bottom: 1px solid var(--border);
	}
	td a {
		display: inline-block;
		min-height: 44px;
		line-height: 44px;
		color: var(--text);
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0;
	}
</style>
