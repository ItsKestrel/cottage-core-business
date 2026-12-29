<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Products</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Export CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Products</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/products"
			today={data.today}
			extra={data.extra}
		/>
	</div>

	<section class="card">
		{#if data.products.length === 0}
			<p class="dim">No sales in this period</p>
		{:else}
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Product</th>
							<th class="n">
								<a href={data.sortHrefs.units} class:on={data.sort === 'units'}>Sold</a>
							</th>
							<th class="n">
								<a href={data.sortHrefs.sales} class:on={data.sort === 'sales'}>Sales</a>
							</th>
							<th class="n">Cost of goods sold</th>
							<th class="n">
								<a href={data.sortHrefs.profit} class:on={data.sort === 'profit'}>Gross profit</a>
							</th>
							<th class="n">Margin</th>
						</tr>
					</thead>
					<tbody>
						{#each data.products as p (p.id)}
							<tr>
								<td><a href={p.href}>{p.name}</a></td>
								<td class="n">{p.sold}</td>
								<td class="n">{p.salesText}</td>
								<td class="n">{p.cogsText}</td>
								<td class="n">
									<strong>{p.profitText}</strong>
									{#if p.costsMissing}<span class="dim">some costs missing</span>{/if}
								</td>
								<td class="n">{p.marginText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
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
	th a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
	}
	th a.on {
		color: var(--text);
		text-decoration: underline;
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
	td .dim {
		display: block;
	}
</style>
