<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Make</title></svelte:head>

<a class="back" href="/"><span aria-hidden="true">&larr;&nbsp;</span>Home</a>
<h1>Make</h1>
<p class="meta">Pick a recipe to make.</p>

{#if data.recipes.length === 0}
	<p>No recipes yet. <a class="textlink" href="/recipes/new">Add a recipe</a></p>
{:else}
	<ul class="recipes">
		{#each data.recipes as r (r.id)}
			<li><a href="/make/{r.id}">{r.name}</a></li>
		{/each}
	</ul>
{/if}

<style>
	.recipes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}
	.recipes a {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0.6rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		color: var(--accent);
		font-weight: 700;
		font-size: 1.05rem;
		text-decoration: none;
	}
</style>
