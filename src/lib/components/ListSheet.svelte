<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import Sheet from './Sheet.svelte';

	let {
		title,
		open,
		onclose,
		children
	}: {
		title: string;
		open: boolean;
		onclose: () => void;
		children: Snippet;
	} = $props();

	// Before JavaScript runs (or without it) the form shows inline, with a Cancel link back.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	const titleId = $props.id();
</script>

{#if hydrated}
	<Sheet {title} {open} {onclose}>
		<div class="body">
			{@render children()}
			<button type="button" class="secondary close" onclick={onclose}>Cancel</button>
		</div>
	</Sheet>
{:else if open}
	<section class="inline" aria-labelledby={titleId}>
		<h2 id={titleId}>{title}</h2>
		<div class="body">
			{@render children()}
			<a class="cancel" href={page.url.pathname}>Cancel</a>
		</div>
	</section>
{/if}

<style>
	.inline {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		margin-bottom: 0.75rem;
		background: var(--bg);
	}
	h2 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}
	.cancel {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.close {
		margin-top: 0.75rem;
		width: 100%;
	}
	/* Shared by the forms each list page puts in the sheet. */
	.body :global(.check) {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
	}
	.body :global(.check input) {
		margin: 0;
	}
	.body :global(.actions) {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.body :global(.secondary) {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
</style>
