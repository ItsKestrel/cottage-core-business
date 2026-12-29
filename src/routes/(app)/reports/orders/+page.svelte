<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Orders</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Download CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Orders</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/orders"
			today={data.today}
		/>
	</div>

	<section class="card">
		{#if data.orders.length === 0}
			<p class="dim">No orders picked up in this period</p>
		{:else}
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Order</th>
							<th class="n">Sales</th>
							<th class="n">Refunds</th>
							<th class="n">Cost of goods sold</th>
							<th class="n">Expenses</th>
							<th class="n">Order profit</th>
						</tr>
					</thead>
					<tbody>
						{#each data.orders as o (o.id)}
							<tr>
								<td>
									<a href={o.href}>{o.title}</a>
									<span class="dim">{o.date}</span>
								</td>
								<td class="n">{o.salesText}</td>
								<td class="n">{o.refundsText}</td>
								<td class="n">
									{o.costText}{#if o.costsMissing}*{/if}
								</td>
								<td class="n">{o.expensesText}</td>
								<td class="n"><strong>{o.profitText}</strong></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
		{#if data.orders.some((o) => o.costsMissing)}
			<p class="dim note">* some costs missing</p>
		{/if}
		{#if data.orders.length > 0}
			<p class="dim note">
				Order profit counts refunds after pickup whenever they were paid, so it can differ from the
				Orders figure on Reports.
			</p>
		{/if}
	</section>

	{#if data.awaiting.length > 0}
		<section class="card">
			<h2>Awaiting pickup</h2>
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Order</th>
							<th class="n">Paid so far</th>
						</tr>
					</thead>
					<tbody>
						{#each data.awaiting as o (o.id)}
							<tr>
								<td>
									<a href={o.href}>{o.title}</a>
									<span class="dim">Due {o.dueText}</span>
								</td>
								<td class="n">{o.paidText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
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
	h2 {
		font-size: 1rem;
		margin: 0 0 0.25rem;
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
		margin-top: -0.6rem;
	}
	.note {
		margin-top: 0.5rem;
	}
</style>
