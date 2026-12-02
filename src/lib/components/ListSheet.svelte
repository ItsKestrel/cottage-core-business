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
	const titleId = `listsheet-${Math.random().toString(36).slice(2, 8)}`;
</script>

{#if hydrated}
	<Sheet {title} {open} {onclose}>
		{@render children()}
		<button type="button" class="secondary close" onclick={onclose}>Cancel</button>
	</Sheet>
{:else if open}
	<section class="inline" aria-labelledby={titleId}>
		<h2 id={titleId}>{title}</h2>
		{@render children()}
		<a class="cancel" href={page.url.pathname}>Cancel</a>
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
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
</style>
