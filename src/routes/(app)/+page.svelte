<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const show = $derived(data.show);
	const hasCards = $derived(
		show.money || show.orders || show.kitchen || show.inventory || data.backupWarnings.length > 0
	);
</script>

<svelte:head><title>Home</title></svelte:head>

{#if data.quick.length > 0}
	<div class="actions">
		{#each data.quick as q (q.href)}
			<!-- No preload on New sale: opening /sell enters Selling mode. -->
			<a
				class="btn"
				class:alt={q.href !== '/sell'}
				href={q.href}
				data-sveltekit-preload-data={q.href === '/sell' ? 'off' : undefined}
			>
				{q.label}
			</a>
		{/each}
	</div>
{/if}

{#if !hasCards && data.quick.length === 0}
	<p class="dim">Use the menu to open your areas.</p>
{/if}

{#if show.money}
	<h1>{data.monthLabel}</h1>
	<a
		class="plain"
		href={data.reportsHref}
		aria-label="{data.monthLabel} reports: Sales {data.salesText}, Gross profit {data.grossProfitText}, Net {data.netText}"
	>
		<div class="grid money">
			<div class="box">
				<span class="dim">Sales</span>
				<div class="big">{data.salesText}</div>
			</div>
			<div class="box">
				<span class="dim">Gross profit</span>
				<div class="big">{data.grossProfitText}</div>
			</div>
			<div class="box">
				<span class="dim">Net</span>
				<div class="big">{data.netText}</div>
			</div>
		</div>
	</a>
{/if}

{#if show.inventory && !data.hasItems}
	<section class="box start">
		<h2>Get started</h2>
		<p class="dim">Add what you keep in stock so Home can tell you when to shop.</p>
		<div class="links">
			<a href="/inventory/new">Add your ingredients</a>
			<a href="/inventory/import">Import your cost list</a>
		</div>
	</section>
{/if}

<div class="grid">
	{#if show.orders}
		<section class="box" aria-labelledby="orders-h">
			<h2 id="orders-h">Orders due</h2>
			{#if data.ordersDue.length > 0}
				<ul class="low">
					{#each data.ordersDue as o (o.id)}
						<li>
							<a class="textlink" href="/orders/{o.id}">{o.title}</a> · {o.dueText} · {o.statusText} ·
							{o.balanceText}
							{#if o.overdue}<span class="tag warn">Overdue</span>{/if}
						</li>
					{/each}
				</ul>
				{#if data.ordersDueMore > 0}
					<a class="more" href="/orders">+{data.ordersDueMore} more</a>
				{/if}
			{:else}
				<p class="dim">No orders due</p>
			{/if}
		</section>
	{/if}
	{#if show.orders}
		<section class="box" aria-labelledby="upcoming-h">
			<h2 id="upcoming-h">Upcoming</h2>
			{#if data.upcoming.length > 0}
				<ul class="low">
					{#each data.upcoming as e (e.id)}
						<li><a class="textlink" href="/events/{e.id}">{e.name}</a> · {e.dateText}</li>
					{/each}
				</ul>
			{:else}
				<p class="dim">No upcoming events</p>
			{/if}
		</section>
	{/if}
	{#if show.kitchen}
		<section class="box" aria-labelledby="progress-h">
			<h2 id="progress-h">In progress</h2>
			{#if data.inProgress.length > 0}
				<ul class="low">
					{#each data.inProgress as l (l.id)}
						<li><a class="textlink" href={l.href}>{l.text}</a></li>
					{/each}
				</ul>
				{#if data.inProgressMore > 0}
					<a class="more" href="/make">+{data.inProgressMore} more</a>
				{/if}
			{:else}
				<p class="dim">Nothing in progress</p>
			{/if}
		</section>
		<section class="box" aria-labelledby="package-h">
			<h2 id="package-h">Ready to package</h2>
			{#if data.readyToPackage.length > 0}
				<ul class="low">
					{#each data.readyToPackage as r (r.itemId)}
						<li><a class="textlink" href="/package?item={r.itemId}">{r.text}</a></li>
					{/each}
				</ul>
			{:else}
				<p class="dim">Nothing to package</p>
			{/if}
		</section>
	{/if}
	{#if data.backupWarnings.length > 0}
		<section class="box" aria-labelledby="backups-h">
			<h2 id="backups-h">Backups</h2>
			<ul class="low">
				{#each data.backupWarnings as w (w)}
					<li>{w}</li>
				{/each}
			</ul>
			<a class="more" href="/settings/backup">Open backups</a>
		</section>
	{/if}
	{#if show.inventory}
		<section class="box" aria-labelledby="low-h">
			<h2 id="low-h">Running low</h2>
			{#if data.runningLowCount > 0}
				<ul class="low">
					{#each data.runningLow as l (l.id)}
						<li>
							<a class="textlink" href={l.href}>{l.name}</a>: {#if l.shortText}{l.shortText}{:else}{l.onHandText}
								(min {l.minimumText}){/if}
							{#if l.action === 'make'}<span class="tag">Make</span>{/if}
						</li>
					{/each}
				</ul>
				{#if data.runningLowMore > 0}
					<a class="more" href="/inventory">+{data.runningLowMore} more</a>
				{/if}
				<a class="more" href="/inventory/shopping">View shopping list</a>
			{:else}
				<p class="dim">Nothing running low</p>
			{/if}
		</section>
	{/if}
	{#if show.kitchen}
		<section class="box" aria-labelledby="ready-h">
			<h2 id="ready-h">Ready to sell</h2>
			{#if data.readyToSell.length > 0}
				<ul class="low">
					{#each data.readyToSell as r (r.id)}
						<li>
							<a class="textlink" href="/products/{r.id}">{r.text}</a>
							{#if r.needsCount}<span class="tag warn">Needs a count</span>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="dim">Nothing in stock yet</p>
			{/if}
		</section>
	{/if}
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
	.plain {
		display: block;
		color: inherit;
		text-decoration: none;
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
	.low {
		margin: 0 0 0.25rem;
		padding-left: 1.1rem;
	}
	.more,
	.links a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.more + .more {
		margin-left: 1rem;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 0 1rem;
	}
	.start {
		margin-bottom: 0.75rem;
	}
	.tag {
		font-size: 0.75rem;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		color: var(--accent-2);
		background: color-mix(in srgb, var(--accent-2) 14%, transparent);
		white-space: nowrap;
	}
	.tag.warn {
		color: var(--warn);
		background: var(--warn-soft);
	}
	.dim,
	p {
		color: var(--text-dim);
		margin: 0;
	}
</style>
