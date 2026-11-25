<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Expenses</title></svelte:head>

<div class="actions">
	<a class="btn" href="/expenses/new">Add expense</a>
</div>

<h1>Expenses</h1>
<nav class="months" aria-label="Month">
	<a class="textlink" href="?month={data.prevMonth}">Previous month</a>
	<strong>{data.monthLabel}</strong>
	{#if data.nextMonth}
		<a class="textlink" href="?month={data.nextMonth}">Next month</a>
	{/if}
</nav>

<div class="box">
	<span class="dim">Business total</span>
	<div class="big">{data.businessText}</div>
	<ul>
		{#each data.categories as c (c.id)}
			<li>{c.name}: {c.text}</li>
		{/each}
	</ul>
	{#if data.personalText}<p class="dim">Personal / not business: {data.personalText}</p>{/if}
</div>

{#if data.rows.length === 0}
	<p>No expenses this month.</p>
	<p><a class="textlink" href="/expenses/new">Add expense</a></p>
{:else}
	<ul class="cards">
		{#each data.rows as r (r.id)}
			<li>
				<a class="card" href="/expenses/{r.id}">
					<span class="dim">{r.date}</span>
					<strong>{r.payeeName}</strong>
					<span>{r.categoryText}</span>
					<span>
						{r.businessText}{#if r.paidText}
							<span class="dim"> of {r.paidText} paid</span>{/if}
					</span>
					{#if r.hasReceipt}<span class="badge">Receipt</span>{/if}
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.months {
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
</style>
