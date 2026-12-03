<script lang="ts">
	import CategoryBars from '../../../lib/components/reports/CategoryBars.svelte';
	import Sheet from '../../../lib/components/Sheet.svelte';
	import { periodQuery } from '../../../lib/report-period';
	import PeriodBar from '../reports/PeriodBar.svelte';
	import MonthBars from './MonthBars.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let showAll = $state(false);
	const filtered = $derived(data.q !== '' || data.cat !== '');
	const periodParams = $derived([...new URLSearchParams(periodQuery(data.period))]);
	const countText = $derived(`${data.count} ${data.count === 1 ? 'expense' : 'expenses'}`);
	const changeDir = $derived(
		data.changeText?.startsWith('▲') ? 'up' : data.changeText?.startsWith('▼') ? 'down' : ''
	);
</script>

<svelte:head><title>Expenses</title></svelte:head>

<div class="page">
	<div class="top">
		<h1>Expenses</h1>
		<a class="btn" href="/expenses/new">Add expense</a>
	</div>
	<PeriodBar
		period={data.period}
		prevHref={data.prevHref}
		nextHref={data.nextHref}
		base="/expenses"
		today={data.today}
		extra={data.extra}
	/>

	<div class="tile">
		<span class="l">Expenses</span>
		<span class="v">{data.totalText}</span>
		<span class="s">
			{#if data.changeText}<span class={changeDir}>{data.changeText}</span> ·
			{/if}{countText}
		</span>
	</div>

	<div class="wide">
		{#if data.months.some((m) => m.cents !== 0)}
			<section class="card">
				<h2>Spent per month <span class="dim">· last 12</span></h2>
				<MonthBars months={data.months} />
			</section>
		{/if}

		{#if data.categories.length > 0}
			<section class="card">
				<h2>
					<span>By category <span class="dim">· tap one to filter the list</span></span>
					<a class="more" href={data.reportHref}>Report →</a>
				</h2>
				<CategoryBars rows={data.categories} />
			</section>
		{/if}
	</div>

	<section class="card">
		<h2>
			<span>Price watch</span>
			{#if data.allRises.length > data.rises.length}
				<button type="button" class="more" onclick={() => (showAll = true)}>All items →</button>
			{/if}
		</h2>
		{#if data.rises.length === 0}
			<p class="dim">No price rises this period</p>
		{:else}
			{@render riseRows(data.rises)}
		{/if}
	</section>

	<form class="find" method="GET" action="/expenses">
		{#each periodParams as [k, v] (k)}
			<input type="hidden" name={k} value={v} />
		{/each}
		<input
			type="search"
			name="q"
			value={data.q}
			placeholder="Search payee, item or note…"
			aria-label="Search"
		/>
		<select
			name="cat"
			aria-label="Category"
			onchange={(e) => e.currentTarget.form?.requestSubmit()}
		>
			<option value="">All categories</option>
			{#each data.categoryOptions as c (c.id)}
				<option value={c.id} selected={c.id === data.cat}>{c.name}</option>
			{/each}
		</select>
		<button>Search</button>
		{#if filtered}
			<a class="clear" href="/expenses?{periodQuery(data.period)}">Clear</a>
		{/if}
	</form>

	{#if data.days.length === 0}
		<p class="dim empty">
			{filtered ? 'No expenses match' : 'No expenses in this period'}
			{#if !filtered}· <a class="textlink" href="/expenses/new">Add expense</a>{/if}
		</p>
	{:else}
		{#each data.days as d (d.date)}
			<h3 class="day">{d.label}</h3>
			<ul class="rows">
				{#each d.rows as r (r.id)}
					<li>
						<a class="row" href="/expenses/{r.id}">
							<span class="who">
								<strong>{r.payeeName}</strong>
								<span class="dim">
									{r.categoryText} · {r.itemCount}{data.showBy && r.byName ? ` · ${r.byName}` : ''}
								</span>
							</span>
							<span class="amt">
								{#if r.hasReceipt}<span role="img" aria-label="Receipt">📎</span>{/if}
								<strong>{r.amountText}</strong>
								{#if r.ofText}<span class="dim">{r.ofText}</span>{/if}
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{/each}
	{/if}
</div>

<Sheet title="Price watch" open={showAll} onclose={() => (showAll = false)} autofocus={false}>
	{@render riseRows(data.allRises)}
	<button type="button" onclick={() => (showAll = false)}>Close</button>
</Sheet>

{#snippet riseRows(list: typeof data.rises)}
	<ul class="rises">
		{#each list as r (r.itemId)}
			<li>
				<span class="item">
					<strong>{r.itemName}</strong> <span class="dim">{r.payeeName}</span>
				</span>
				<span class="price">
					{r.nowText} <span class="dim">{r.wasText}</span> <span class="up">{r.pctText}</span>
				</span>
			</li>
		{/each}
	</ul>
{/snippet}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	h1 {
		font-size: 1.2rem;
		margin: 0;
	}
	.tile {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--accent);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		background: var(--accent-soft);
	}
	.tile .l,
	.tile .s {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.tile .v {
		font-size: 1.8rem;
		font-weight: 700;
		color: var(--accent);
		font-variant-numeric: tabular-nums;
	}
	.up {
		color: var(--warn);
		font-weight: 600;
	}
	.down {
		color: var(--badge-3);
		font-weight: 600;
	}
	.wide {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card h2 {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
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
	.more {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 0.85rem;
		font-weight: 400;
		color: var(--accent);
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}
	.rises {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rises li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.1rem 0.75rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
	.rises li:last-child {
		border-bottom: 0;
	}
	.price {
		font-variant-numeric: tabular-nums;
	}
	.find {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}
	.find input[type='search'] {
		flex: 1 1 12rem;
		min-width: 0;
	}
	.find select {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.clear {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.5rem;
	}
	.empty {
		text-align: center;
	}
	.day {
		margin: 0.5rem 0 0;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-dim);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: 44px;
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--border);
		color: inherit;
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.amt {
		display: inline-flex;
		align-items: baseline;
		gap: 0.35rem;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	@media (min-width: 900px) {
		.wide {
			flex-direction: row;
			align-items: flex-start;
		}
		.wide > .card {
			flex: 1;
		}
	}
</style>
