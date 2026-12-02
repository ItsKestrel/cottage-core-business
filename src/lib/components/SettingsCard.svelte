<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance } from '$app/forms';
	import type { CardId } from '../server/settings-form';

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
</script>

<section class="card" aria-labelledby="{id}-h">
	<h2 id="{id}-h">
		{title}
		{#if !editing}
			<a
				class="link"
				href="?edit={id}"
				onclick={(e) => {
					if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
					e.preventDefault();
					onedit();
				}}
			>
				Edit
			</a>
		{/if}
	</h2>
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
				<button type="button" class="secondary" onclick={oncancel}>Cancel</button>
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
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.25rem;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-dim, var(--text));
	}
	h2 .link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-left: auto;
		font-weight: 400;
		font-size: 0.9rem;
		text-transform: none;
		letter-spacing: 0;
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
		background: transparent;
		color: var(--text);
		border: 1px solid var(--border);
	}
	.actions button {
		min-height: 44px;
	}
</style>
