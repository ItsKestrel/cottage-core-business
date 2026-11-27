<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Make history</title></svelte:head>

<p><a class="textlink" href="/inventory?kind=made">Back to Inventory</a></p>
<h1>Make history</h1>

{#if data.entries.length === 0}
	<p>Nothing made yet.</p>
{:else}
	<ul class="history">
		{#each data.entries as e (e.id)}
			{@render row(e)}
		{/each}
	</ul>
{/if}

<!-- Packs (Task 12) join as another row type; the row snippet branches on `type`. -->
{#snippet row(e: (typeof data.entries)[number])}
	<li class:voided={e.voided}>
		<a class="name" href={e.href}>{e.recipeName}</a>
		<span class="dim">{e.date}</span>
		{#if e.voided}<span class="badge">Voided</span>{/if}
		<div>
			Stage: {e.stageText} - Stored: {e.storedText} - Cost: {e.costText}
			{#if e.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
		</div>
		{#if e.children.length}
			<ul class="children">
				{#each e.children as c (c.id)}
					{@render row(c)}
				{/each}
			</ul>
		{/if}
	</li>
{/snippet}

<style>
	ul {
		list-style: none;
		padding: 0;
	}
	.history > li {
		padding: 0.75rem 0;
		border-bottom: 1px solid var(--border, #ddd);
	}
	.children {
		margin: 0.5rem 0 0 1.25rem;
	}
	.children li {
		padding: 0.25rem 0;
	}
	.voided {
		opacity: 0.6;
	}
	.name {
		min-height: 44px;
		display: inline-flex;
		align-items: center;
	}
	.dim {
		opacity: 0.7;
	}
</style>
