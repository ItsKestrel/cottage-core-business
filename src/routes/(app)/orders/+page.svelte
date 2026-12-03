<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Orders</title></svelte:head>

<div class="top">
	<h1>Orders</h1>
	<a class="btn" href="/orders/new">New order</a>
</div>

<nav class="filters" aria-label="Show">
	<a class="chip" href="/orders" aria-current={data.show === 'open' ? 'page' : undefined}>Open</a>
	<a class="chip" href="/orders?show=all" aria-current={data.show === 'all' ? 'page' : undefined}>
		All
	</a>
</nav>

{#if data.orders.length}
	<ul class="list">
		{#each data.orders as o (o.id)}
			<li>
				<a href="/orders/{o.id}">
					<span class="l1">
						<strong>{o.title}</strong>
						{#if o.overdue}<span class="overdue">Overdue</span>{/if}
						<span class="status {o.status}">{o.statusText}</span>
					</span>
					<span class="l2">
						<span class="dim">
							{o.dueText}{data.showBy && o.byName ? ` · ${o.byName}` : ''}
						</span>
						{#if o.balanceText}<span class="bal">{o.balanceText}</span>{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{:else}
	<p class="dim">{data.show === 'open' ? 'No open orders.' : 'No orders yet.'}</p>
{/if}

<style>
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}
	.filters {
		display: flex;
		margin: 0.5rem 0 0.75rem;
	}
	.filters a {
		display: inline-flex;
		align-items: center;
		text-decoration: none;
	}
	.filters a[aria-current='page'] {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}
	.list {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.list a {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.2rem;
		min-height: 56px;
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--border);
		text-decoration: none;
		color: var(--text);
	}
	.l1 {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
	}
	.l1 strong {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.l1 > :not(strong) {
		flex: none;
	}
	.l2 {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.bal {
		font-weight: 700;
		white-space: nowrap;
	}
</style>
