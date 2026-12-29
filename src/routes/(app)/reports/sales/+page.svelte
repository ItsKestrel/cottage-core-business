<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import ChannelDayBars from '../../../../lib/components/reports/ChannelDayBars.svelte';
	import CategoryBars from '../../../../lib/components/reports/CategoryBars.svelte';
	import { formatMoney } from '../../../../lib/money';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Axis ticks: whole dollars read cleaner, cents only when a tick needs them.
	const money = (cents: number) =>
		formatMoney(Math.round(cents), data.currency, 'en-US').replace(/\.00$/, '');
	const trend = (sub: string | null) =>
		sub?.startsWith('▲') ? 'up' : sub?.startsWith('▼') ? 'down' : '';
</script>

<svelte:head><title>Sales</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.csvHref}>Download CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Sales</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/sales"
			today={data.today}
		/>
	</div>

	<div class="tiles">
		{#each data.tiles as t (t.label)}
			<div class="tile">
				<div class="l">{t.label}</div>
				<div class="v">{t.value}</div>
				{#if t.sub}<div class="s {trend(t.sub)}">{t.sub}</div>{/if}
				{#if t.label === 'Gross profit' && data.costsMissing}
					<a class="missing" href={data.costsMissingHref}>Some costs missing</a>
				{/if}
			</div>
		{/each}
	</div>

	{#if data.period.kind !== 'day'}
		<section class="card byday">
			<h2>
				{#if data.byMonth}
					Sales per month <span class="dim">· tap a bar for that month</span>
				{:else}
					Sales per day <span class="dim">· tap a bar for that day</span>
				{/if}
			</h2>
			<ChannelDayBars
				bars={data.bars}
				{money}
				title="Booth sales and orders, {data.period.label}"
			/>
			{#if !data.hasSales}<p class="dim empty">No sales in this period</p>{/if}
		</section>
	{/if}

	<div class="row2">
		<section class="card">
			<h2>Booth and orders</h2>
			<table>
				<thead>
					<tr>
						<th></th><th class="n">Sales</th><th class="n">Count</th><th class="n">Average</th>
						<th class="n">Gross profit</th>
					</tr>
				</thead>
				<tbody>
					{#each data.channels as c (c.label)}
						<tr>
							<td><a class="rowlink" href={c.href}>{c.label} →</a></td>
							<td class="n" data-label="Sales">{c.salesText}</td>
							<td class="n" data-label="Count">{c.countText}</td>
							<td class="n" data-label="Average">{c.averageText}</td>
							<td class="n" data-label="Gross profit">{c.profitText}</td>
						</tr>
					{/each}
					<tr class="total">
						<td>Total</td>
						<td class="n" data-label="Sales">{data.totalRow.salesText}</td>
						<td class="n" data-label="Count">{data.totalRow.countText}</td>
						<td class="n" data-label="Average">{data.totalRow.averageText}</td>
						<td class="n" data-label="Gross profit">{data.totalRow.profitText}</td>
					</tr>
				</tbody>
			</table>
		</section>
		<section class="card">
			<h2>Top products</h2>
			{#if data.topProducts.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<CategoryBars rows={data.topProducts} />
			{/if}
			<a class="foot" href={data.allProductsHref}>All products →</a>
		</section>
	</div>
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
	.tiles {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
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
	.tile .s.up {
		color: var(--badge-3);
	}
	.tile .s.down {
		color: var(--warn);
	}
	.tile .v {
		font-size: 1.4rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.missing {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 0.85rem;
		color: var(--warn);
		font-weight: 600;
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
	/* As on the Overview, the chart's legend sits at the right end of the title line when there's room. */
	.byday {
		position: relative;
	}
	@media (min-width: 641px) {
		.byday :global(.legend) {
			position: absolute;
			top: 0.75rem;
			right: 0.75rem;
		}
	}
	.empty {
		text-align: center;
		margin-top: 0.25rem;
	}
	.row2 {
		display: flex;
		gap: 0.6rem;
		align-items: flex-start;
	}
	.row2 > .card {
		flex: 1;
	}
	.row2 > .card:first-child {
		flex: 1.3;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th {
		font-size: 0.75rem;
		color: var(--text-dim);
		font-weight: 600;
		text-align: right;
		padding: 0 0 0.2rem 0.4rem;
	}
	td {
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--border);
	}
	td.n {
		padding-left: 0.4rem;
	}
	tr.total td {
		font-weight: 700;
		border-bottom: 0;
	}
	.rowlink {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--text);
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.foot {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 0.85rem;
		color: var(--text-dim);
		text-decoration: none;
	}
	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.row2 {
			flex-direction: column;
			align-items: stretch;
		}
		/* Each row stacks its figures under the label, two to a line, so a month of dollars never spills sideways. */
		thead {
			display: none;
		}
		tr {
			display: grid;
			grid-template-columns: 1fr 1fr;
			column-gap: 0.75rem;
			padding: 0.25rem 0;
			border-bottom: 1px solid var(--border);
		}
		tr:last-child {
			border-bottom: 0;
		}
		td {
			border-bottom: 0;
		}
		td:first-child {
			grid-column: 1 / -1;
		}
		td.n {
			display: flex;
			justify-content: space-between;
			gap: 0.5rem;
			padding-left: 0;
		}
		td.n::before {
			content: attr(data-label);
			color: var(--text-dim);
			font-size: 0.75rem;
		}
	}
</style>
