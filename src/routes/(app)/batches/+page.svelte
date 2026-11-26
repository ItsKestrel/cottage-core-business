<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Batches</title></svelte:head>

<div class="head">
	<h1>Batches</h1>
	<a class="btn primary" href="/batches/new">Record batch</a>
</div>

<nav class="tabs" aria-label="Batch list">
	<a href="/batches" aria-current={data.voided ? undefined : 'page'}>Recorded</a>
	<a href="/batches?voided=1" aria-current={data.voided ? 'page' : undefined}>With voided</a>
</nav>

{#if data.batches.length === 0}
	<p class="dim">
		No batches yet. <a class="textlink" href="/batches/new">Record a batch</a>
	</p>
{:else}
	<ul class="batches">
		{#each data.batches as b (b.id)}
			<li>
				<a href="/batches/{b.id}" class:voided={b.voided}>
					<span class="name">{b.recipeName}</span>
					<span class="dim">
						{b.dateText} - {b.batchesText} - {b.madeText}{#if b.frozenText}, {b.frozenText}{/if}
					</span>
					<span class="cost">
						{b.perItemText === '-' ? '-' : `${b.perItemText} each`}
						{#if b.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
						{#if b.kit}<span class="badge kit">Kit</span>{/if}
						{#if b.voided}<span class="badge">Voided</span>{/if}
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
	.batches {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	.batches a {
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
	.batches a.voided {
		opacity: 0.7;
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
	.badge.kit {
		border-color: var(--border);
		color: var(--text-dim);
	}
</style>
