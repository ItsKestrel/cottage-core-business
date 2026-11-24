<script lang="ts">
	import { formatMoney } from '../../lib/money';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Home</title></svelte:head>

<div class="actions">
	<a class="btn" href="/sell">New sale</a>
	<a class="btn alt" href="/expenses-new">Add expense</a>
	<a class="btn alt" href="/batches-new">Record batch</a>
	<a class="btn alt" href="/orders-new">New order</a>
</div>

<h1>{data.monthLabel}</h1>
<div class="grid money">
	<div class="box">
		<span class="dim">Sales</span>
		<div class="big">{formatMoney(data.salesCents, data.currency)}</div>
	</div>
	<div class="box">
		<span class="dim">Expenses</span>
		<div class="big">{formatMoney(data.expensesCents, data.currency)}</div>
	</div>
	<div class="box">
		<span class="dim">Net</span>
		<div class="big">{formatMoney(data.netCents, data.currency)}</div>
	</div>
</div>

<div class="grid">
	<section class="box">
		<h2>Orders due</h2>
		<p class="dim">No orders due</p>
	</section>
	<section class="box">
		<h2>Running low</h2>
		<p class="dim">Nothing running low</p>
	</section>
	<section class="box">
		<h2>Ready to sell</h2>
		<p class="dim">Nothing ready to sell yet</p>
	</section>
	<section class="box">
		<h2>Prep kits</h2>
		<p class="dim">No prep kits waiting</p>
	</section>
	<section class="box">
		<h2>Upcoming</h2>
		<p class="dim">No upcoming events</p>
	</section>
</div>

<style>
	h1 {
		font-size: 1.2rem;
	}
	h2 {
		font-size: 1rem;
		margin: 0 0 0.25rem;
	}
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
		gap: 0.5rem;
	}
	.btn {
		min-height: 48px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 6px;
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 600;
		text-decoration: none;
	}
	.btn.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}
	.money {
		grid-template-columns: repeat(3, 1fr);
	}
	.box {
		border: 1px solid var(--border);
		border-radius: 6px;
		padding: 0.75rem;
	}
	.big {
		font-size: 1.25rem;
		font-weight: 700;
	}
	.dim,
	p {
		color: var(--text-dim);
		margin: 0;
	}
</style>
