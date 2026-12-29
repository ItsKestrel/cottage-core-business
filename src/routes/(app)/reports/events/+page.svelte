<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Events</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Export CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Events</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/events"
			today={data.today}
		/>
	</div>

	<section class="card">
		{#if data.events.length === 0}
			<p class="dim">No events in this period</p>
		{:else}
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Event</th>
							<th class="n">Sales</th>
							<th class="n">Cost</th>
							<th class="n">Giveaways &amp; waste</th>
							<th class="n">Supplies</th>
							<th class="n">Expenses</th>
							<th class="n">Event profit (not cash Net)</th>
						</tr>
					</thead>
					<tbody>
						{#each data.events as e (e.id)}
							<tr>
								<td>
									<a href={e.href}>{e.name}</a>
									<span class="dim">{e.date}</span>
								</td>
								<td class="n">{e.salesText}</td>
								<td class="n">
									{e.costText}{#if e.costsMissing}*{/if}
								</td>
								<td class="n">{e.wasteText}</td>
								<td class="n">{e.suppliesText}</td>
								<td class="n">{e.expensesText}</td>
								<td class="n"><strong>{e.profitText}</strong></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
		{#if data.events.some((e) => e.costsMissing)}
			<p class="dim note">* some costs missing</p>
		{/if}
		<p class="dim note">
			Totals cover everything tagged to each event, so they can differ from the Events figure on
			Reports.
		</p>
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
