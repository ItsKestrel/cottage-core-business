<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Recipes</title></svelte:head>

<div class="head">
	<h1>Recipes</h1>
	<a class="btn primary" href="/recipes/new">New recipe</a>
</div>

<nav class="tabs" aria-label="Recipe list">
	<a href="/recipes" aria-current={data.archived ? undefined : 'page'}>Recipes</a>
	<a href="/recipes?archived=1" aria-current={data.archived ? 'page' : undefined}>Archived</a>
</nav>

{#if data.recipes.length === 0}
	<p>
		{#if data.archived}
			No archived recipes.
		{:else}
			No recipes yet. <a class="textlink" href="/recipes/new">Add your first recipe</a>
		{/if}
	</p>
{:else}
	<ul class="recipes">
		{#each data.recipes as r (r.id)}
			<li>
				<a href="/recipes/{r.id}">
					<span class="name">{r.name}</span>
					{#if r.productName}<span class="dim">{r.productName}</span>{/if}
					<span class="cost">
						{r.perItemText} per item
						{#if r.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border-radius: 6px;
		text-decoration: none;
		font-weight: 600;
	}
	.btn.primary {
		background: var(--accent);
		color: var(--accent-text);
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin: 0.5rem 0 1rem;
	}
	.tabs a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
	}
	.tabs a[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.recipes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	.recipes a {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-height: 44px;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		color: var(--text);
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.name {
		font-weight: 700;
		font-size: 1.1rem;
		color: var(--accent);
	}
	.dim {
		color: var(--text-dim);
	}
	.badge {
		margin-left: 0.25rem;
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
</style>
