<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Shopping list</title></svelte:head>

<div class="head">
	<h1>Shopping list</h1>
	<div class="actions no-print">
		<a class="btn" href="/inventory">Back to inventory</a>
		{#if data.groups.length || data.forOrders.length}
			<button type="button" onclick={() => window.print()}>Print</button>
		{/if}
	</div>
</div>

{#if data.groups.length === 0 && data.forOrders.length === 0}
	<p class="dim">Nothing to buy. Everything is at or above its minimum.</p>
{:else}
	{#each data.groups as group (group.title)}
		<section>
			<h2>{group.title}</h2>
			<ul>
				{#each group.lines as line (line.id)}
					<li>
						<label>
							<input type="checkbox" />
							<span class="text">
								<a class="name textlink" href="/inventory/{line.id}">{line.name}</a>
								<span class="need">{line.needText}</span>
								{#if line.suggestionText}<span class="buy">{line.suggestionText}</span>{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
	{#if data.forOrders.length}
		<section>
			<h2>For confirmed orders</h2>
			<ul>
				{#each data.forOrders as line (line.id)}
					<li>
						<label>
							<input type="checkbox" />
							<span class="text">
								<a class="name textlink" href="/inventory/{line.id}">{line.name}</a>
								<span class="need">{line.needText}</span>
								<span class="need">{line.forText}</span>
								{#if line.suggestionText}<span class="buy">{line.suggestionText}</span>{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	h1 {
		font-size: 1.2rem;
	}
	h2 {
		font-size: 1rem;
		margin: 1rem 0 0.25rem;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.btn,
	button {
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		padding: 0 1rem;
		text-decoration: none;
	}
	.btn {
		border-radius: 6px;
		background: var(--accent-soft);
		color: var(--text);
		font-weight: 600;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		border-bottom: 1px solid var(--border);
	}
	label {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 44px;
		padding: 0.4rem 0;
		margin: 0;
	}
	label input {
		margin: 0;
		width: 1.4rem;
		height: 1.4rem;
		flex-shrink: 0;
	}
	.text {
		display: flex;
		flex-wrap: wrap;
		gap: 0.1rem 0.75rem;
	}
	.name {
		font-weight: 600;
	}
	.need,
	.buy {
		color: var(--text-dim);
	}
	input:checked + .text {
		text-decoration: line-through;
		opacity: 0.6;
	}
	.dim {
		color: var(--text-dim);
	}
	@media print {
		.no-print {
			display: none;
		}
	}
</style>
