<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance } from '../backend/enhance';
	import { page } from '$app/state';
	import type { CardId } from '../core/settings-form';

	type Props = {
		id: CardId;
		title: string;
		editing: boolean;
		onedit: () => void;
		oncancel: () => void;
		onsaved?: () => void;
		read: Snippet;
		form: Snippet;
		note?: string;
		saved?: boolean;
	};
	let {
		id,
		title,
		editing,
		onedit,
		oncancel,
		onsaved,
		read,
		form,
		note,
		saved = false
	}: Props = $props();

	/** A plain click acts in place; modified clicks (new tab etc.) follow the link. */
	const inPlace = (act: () => void) => (e: MouseEvent) => {
		if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		act();
	};
</script>

<section class="card" aria-labelledby="{id}-h">
	<div class="head">
		<h2 id="{id}-h">{title}</h2>
		{#if !editing}
			<a class="link" href="?edit={id}" onclick={inPlace(onedit)}>Edit</a>
		{/if}
	</div>
	{#if editing}
		<!-- An edit form: keep the typed values on a failed save instead of resetting them. -->
		<form
			method="post"
			action="?/{id}"
			use:enhance={() =>
				async ({ result, update }) => {
					await update({ reset: false });
					if (result.type === 'success') (onsaved ?? oncancel)();
				}}
		>
			{@render form()}
			<div class="actions">
				<button type="submit">Save</button>
				<a class="secondary" href={page.url.pathname} onclick={inPlace(oncancel)}>Cancel</a>
			</div>
		</form>
	{:else}
		{@render read()}
		{#if saved}<p role="status">Saved.</p>{/if}
	{/if}
	{#if note}<p class="note">{note}</p>{/if}
</section>

<style>
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		margin: 0 0 1rem;
		background: var(--bg);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.25rem;
	}
	h2 {
		margin: 0;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-dim, var(--text));
	}
	.head .link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-left: auto;
		font-size: 0.9rem;
	}
	.note {
		margin: 0.4rem 0 0;
		font-size: 0.85rem;
		color: var(--text-dim, var(--text));
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.secondary {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		padding: 0.4rem 1rem;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		border: 1px solid var(--border);
		font-weight: 600;
		text-decoration: none;
	}
	.actions button,
	.secondary {
		min-height: 44px;
	}
</style>
