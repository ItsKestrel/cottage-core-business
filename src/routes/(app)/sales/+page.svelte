<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Sales</title></svelte:head>

<h1>Sales</h1>
<nav class="days" aria-label="Day">
	<a class="textlink" href="?date={data.prevDate}">Previous day</a>
	<strong>{data.isToday ? 'Today' : data.dateText}</strong>
	{#if data.nextDate}
		<a class="textlink" href="?date={data.nextDate}">Next day</a>
	{/if}
</nav>

<div class="box">
	<span class="dim">
		{data.dayTax ? 'Day total (with tax)' : 'Day total'} · {data.count}
		{data.count === 1 ? 'sale' : 'sales'}
	</span>
	<div class="big">{data.dayTotalText}</div>
	{#if data.dayTax}
		<span class="dim">Tax {data.dayTax.taxText} · Before tax {data.dayTax.beforeTaxText}</span>
	{/if}
</div>

{#if data.rows.length === 0}
	<p>No sales {data.isToday ? 'yet today' : 'on this day'}.</p>
{:else}
	<ul class="cards">
		{#each data.rows as r (r.id)}
			<li>
				<a class="card" class:voided={r.voided} href="/sales/{r.id}">
					<span class="dim">
						{r.time}{#if r.event}
							· {r.event}{/if}
						· {r.payment}
					</span>
					<strong>
						{r.totalText}{#if r.voided}
							<span class="badge">Voided</span>{/if}
					</strong>
					<span>{r.items}</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.days {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}
	.cards {
		list-style: none;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-height: 44px;
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		color: inherit;
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.voided {
		opacity: 0.6;
	}
	.voided strong {
		text-decoration: line-through;
	}
</style>
