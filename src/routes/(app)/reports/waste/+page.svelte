<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import PeriodBar from '../PeriodBar.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Giveaways and waste</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Download CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Giveaways and waste</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/waste"
			today={data.today}
		/>
	</div>

	<p class="note">
		For information only, not tax advice. Under cash basis, ingredients were already deducted when
		you bought them, so giveaways and waste add no further deduction. Retail value matters mainly
		for donations to qualified charities. Check with a tax professional.
	</p>

	<div class="tiles">
		<section class="card">
			<h2>Given away</h2>
			<strong>{data.givenAway.costText}</strong>
			<span class="dim">at cost</span>
			<strong>{data.givenAway.retailText}</strong>
			<span class="dim">at retail value</span>
		</section>
		<section class="card">
			<h2>Tossed</h2>
			<strong>{data.tossed.costText}</strong>
			<span class="dim">at cost</span>
			<strong>{data.tossed.retailText}</strong>
			<span class="dim">at retail value</span>
		</section>
	</div>

	<section class="card">
		<h2>By product</h2>
		{#if data.byProduct.length === 0}
			<p class="dim">No giveaways or waste in this period</p>
		{:else}
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Product</th>
							<th class="n">Given away</th>
							<th class="n">Tossed</th>
							<th class="n">At cost</th>
							<th class="n">At retail value</th>
						</tr>
					</thead>
					<tbody>
						{#each data.byProduct as p (p.id)}
							<tr>
								<td><a href={p.href}>{p.name}</a></td>
								<td class="n">{p.givenQty}</td>
								<td class="n">{p.tossedQty}</td>
								<td class="n">{p.costText}</td>
								<td class="n">{p.retailText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="card">
		<h2>By event</h2>
		{#if data.byEvent.length === 0}
			<p class="dim">Nothing in this period</p>
		{:else}
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th>Event</th>
							<th class="n">At cost</th>
							<th class="n">At retail value</th>
						</tr>
					</thead>
					<tbody>
						{#each data.byEvent as e (e.id)}
							<tr>
								<td>
									{#if e.href}<a href={e.href}>{e.name}</a>{:else}{e.name}{/if}
								</td>
								<td class="n">{e.costText}</td>
								<td class="n">{e.retailText}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="card">
		<h2>Prep kits and made items</h2>
		{#if data.lotsTossed.length === 0}
			<p class="dim">None in this period</p>
		{:else}
			<ul>
				{#each data.lotsTossed as l (l.id)}
					<li>
						<span>{l.itemName} <span class="dim">{l.kindText} {l.occurredOn}</span></span>
						<span class="n">{l.costText} at cost</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="card">
		<h2>Count adjustments</h2>
		{#if data.countAdjustments.rows === 0}
			<p class="dim">No count adjustments in this period</p>
		{:else}
			<p class="line">
				<strong>{data.countAdjustments.costText}</strong>
				<span class="dim">
					at cost, from {data.countAdjustments.rows}
					{data.countAdjustments.rows === 1 ? 'adjustment' : 'adjustments'}
				</span>
			</p>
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
	h2 {
		font-size: 0.95rem;
		margin: 0 0 0.4rem;
	}
	.note {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-dim);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		gap: 0.75rem;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.tiles .card strong {
		display: block;
		font-size: 1.15rem;
		font-variant-numeric: tabular-nums;
	}
	.tiles .card .dim {
		display: block;
		margin-bottom: 0.3rem;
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
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.4rem;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
	}
	.n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.line {
		margin: 0;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0;
	}
</style>
