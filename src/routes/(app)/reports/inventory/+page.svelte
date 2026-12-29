<script lang="ts">
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import ReportSwitch from '../ReportSwitch.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Inventory value</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Reports</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.exportHref}>Export CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Inventory value</h1>
		<span class="dim">As of today</span>
	</div>

	<section class="card">
		<h2>Total at cost</h2>
		<strong class="big">{data.totalText}</strong>
	</section>

	{#each data.groups as g (g.label)}
		<section class="card">
			<h2>{g.label} <span class="dim">{g.totalText}</span></h2>
			{#if g.rows.length === 0}
				<p class="dim">Nothing here</p>
			{:else}
				<div class="scroll">
					<table>
						<thead>
							<tr>
								<th>Name</th>
								<th class="n">On hand</th>
								<th class="n">Value</th>
							</tr>
						</thead>
						<tbody>
							{#each g.rows as r (r.id)}
								<tr>
									<td><a href={r.href}>{r.name}</a></td>
									<td class="n">{r.qtyText}</td>
									<td class="n">
										{r.valueText}
										{#if r.unpriced}<span class="dim">no cost yet</span>{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/each}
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
