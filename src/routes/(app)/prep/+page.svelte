<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { toast } from '../../../lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// After prepping: say so once, then drop ?prepped= so a reload doesn't repeat it.
	onMount(() => {
		if (!data.prepped) return;
		toast.show({
			message: `Prepped ${data.prepped} ${data.prepped === 1 ? 'kit' : 'kits'}`,
			tone: 'info'
		});
		const url = new URL(page.url.href);
		url.searchParams.delete('prepped');
		goto(url, { state: page.state, shallow: true, replace: true });
	});
</script>

<svelte:head><title>Prep</title></svelte:head>

<div class="head">
	<h1>Prep</h1>
	<a class="btn primary" href="/prep/new">New prep</a>
</div>

<nav class="tabs" aria-label="Prep list">
	<a href="/prep" aria-current={data.done ? undefined : 'page'}>Waiting</a>
	<a href="/prep?done=1" aria-current={data.done ? 'page' : undefined}>Done</a>
</nav>

{#if data.kits.length === 0}
	<p class="dim">
		{#if data.done}
			Nothing done yet.
		{:else}
			No prep kits waiting. <a class="textlink" href="/prep/new">Prep some ingredients</a>
		{/if}
	</p>
{:else}
	<ul class="kits">
		{#each data.kits as k (k.id)}
			<li>
				<a href="/prep/{k.id}">
					<span class="name">{k.recipeName}</span>
					<span class="dim">
						{k.batchesText} - prepped {k.dateText}
						{#if data.done}- {k.statusText}{/if}
					</span>
					<span class="cost">
						{k.costText}
						{#if k.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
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
	.kits {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	.kits a {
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
