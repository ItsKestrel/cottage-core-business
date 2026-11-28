<script lang="ts">
	import StackedDayBars from '../../../lib/components/reports/StackedDayBars.svelte';
	import CategoryBars from '../../../lib/components/reports/CategoryBars.svelte';
	import { formatMoney } from '../../../lib/money';
	import PeriodBar from './PeriodBar.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Axis ticks: whole dollars read cleaner, cents only when a tick needs them.
	const money = (cents: number) =>
		formatMoney(Math.round(cents), data.currency, 'en-US').replace(/\.00$/, '');
	const heroSub = $derived([data.marginText, data.changeText].filter(Boolean).join(' · '));
</script>

<svelte:head><title>Reports</title></svelte:head>

<div class="reports">
	<div class="top">
		<h1>Reports</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports"
			today={data.today}
		/>
	</div>

	<div class="tiles">
		<div class="tile hero">
			<div class="l">Gross profit</div>
			<div class="v">{data.grossProfitText}</div>
			{#if heroSub}<div class="s">{heroSub}</div>{/if}
			{#if data.costsMissing}
				<a class="missing" href={data.costsMissingHref}>Some costs missing</a>
			{/if}
		</div>
		<div class="tile">
			<div class="l">Sales</div>
			<div class="v">{data.salesText}</div>
			{#if data.channelText}<div class="s">{data.channelText}</div>{/if}
		</div>
		<div class="tile">
			<div class="l">Cost of goods sold</div>
			<div class="v">{data.cogsText}</div>
			<div class="s">ingredients + packaging used</div>
		</div>
	</div>

	{#if data.period.kind === 'day'}
		<section class="card">
			<h2>Sales by channel</h2>
			{#if data.dayRows.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<table class="rows">
					<thead>
						<tr><th></th><th>Sales</th><th>Cost of goods sold</th><th>Gross profit</th></tr>
					</thead>
					<tbody>
						{#each data.dayRows as r (r.key)}
							<tr>
								<td>
									{#if r.href}<a href={r.href}>{r.label}</a>{:else}{r.label}{/if}
									{#if r.costsMissing}<span class="flag">costs missing</span>{/if}
								</td>
								<td class="n">{r.salesText}</td>
								<td class="n">{r.cogsText}</td>
								<td class="n">{r.grossProfitText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</section>
	{:else}
		<section class="card byday">
			<h2>
				{#if data.byMonth}
					By month <span class="dim">· tap a bar for that month</span>
				{:else}
					By day <span class="dim">· tap a bar for that day</span>
				{/if}
			</h2>
			<StackedDayBars
				bars={data.bars}
				directLabel={data.directLabel}
				{money}
				title="Gross profit and cost of goods sold, {data.period.label}"
			/>
			{#if !data.hasSales}<p class="dim empty">No sales in this period</p>{/if}
		</section>
	{/if}

	<div class="row2">
		<section class="card cash">
			<h2>Cash flow</h2>
			<div class="ln"><span>Income</span><span class="n">{data.cash.incomeText}</span></div>
			<div class="ln"><span>Expenses</span><span class="n">{data.cash.expensesText}</span></div>
			<div class="ln net"><span>Net</span><span class="n">{data.cash.netText}</span></div>
			{#if data.cash.categories.length > 0}
				<h3 class="sub">Expenses by category</h3>
				<CategoryBars rows={data.cash.categories} />
			{/if}
		</section>
		<section class="card">
			<h2>Top sellers</h2>
			{#if data.topSellers.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<table class="top5">
					<thead>
						<tr><th>Product</th><th>Sold</th><th>Sales</th><th>Gross profit</th></tr>
					</thead>
					<tbody>
						{#each data.topSellers as p (p.productId)}
							<tr>
								<td>
									{p.name}
									{#if p.costsMissing}<span class="flag">costs missing</span>{/if}
								</td>
								<td class="n">{p.sold}</td>
								<td class="n">{p.salesText}</td>
								<td class="n">{p.grossProfitText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
			<a class="foot" href={data.allProductsHref}>Ranked by gross profit · all products →</a>
		</section>
	</div>

	<nav class="links" aria-label="More reports">
		{#each data.links as l (l.href)}
			<a href={l.href}>{l.label}</a>
		{/each}
	</nav>
</div>

<style>
	.reports {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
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
		display: flex;
		gap: 0.6rem;
	}
	.tile {
		flex: 1;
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
	}
	.tile.hero {
		background: var(--accent-soft);
		border-color: var(--accent);
	}
	.tile.hero .v {
		font-size: 1.8rem;
		color: var(--accent);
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
	/* As in the mockup, the chart's legend sits at the right end of the title line when there's room. */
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
	.row2 > .cash {
		flex: 1.15;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
	}
	.ln.net {
		font-weight: 700;
		border-bottom: 0;
		border-top: 1px solid var(--border);
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.sub {
		font-size: 0.8rem;
		font-weight: 400;
		color: var(--text-dim);
		margin: 0.5rem 0 0.15rem;
		text-transform: uppercase;
		letter-spacing: 0.03em;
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
		padding: 0 0 0.2rem;
	}
	th:first-child {
		text-align: left;
	}
	td {
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--border);
	}
	td.n {
		padding-left: 0.5rem;
	}
	tbody tr:last-child td {
		border-bottom: 0;
	}
	.flag {
		margin-left: 0.4rem;
		font-size: 0.75rem;
		color: var(--warn);
	}
	.foot {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 0.85rem;
		color: var(--text-dim);
		text-decoration: none;
	}
	.links {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.links a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		border: 1px solid var(--border);
		background: var(--accent-soft);
		border-radius: 999px;
		padding: 0 0.9rem;
		font-size: 0.85rem;
		color: var(--text);
		text-decoration: none;
	}
	@media (max-width: 640px) {
		.tiles,
		.row2 {
			flex-direction: column;
			align-items: stretch;
		}
	}
</style>
