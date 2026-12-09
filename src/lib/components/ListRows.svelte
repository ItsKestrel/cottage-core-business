<script lang="ts" generics="T extends ListItem">
	import { enhance as formEnhance } from '$app/forms';
	import type { Snippet } from 'svelte';
	import type { ListItem, ListSheetState } from './list-sheet.svelte';

	let {
		sheet,
		items,
		archived,
		addLabel,
		restoreAction,
		archivedName,
		archivedLabel = 'Archived',
		enhance = formEnhance
	}: {
		sheet: ListSheetState<T>;
		/** Active items, in order. */
		items: T[];
		archived: T[];
		/** The faint add row's text, e.g. "+ add payment type". */
		addLabel: string;
		/** The restore action's name, e.g. "restorePayment". */
		restoreAction?: string;
		/** How an archived item reads; its name by default. */
		archivedName?: Snippet<[T]>;
		/** The archived section's heading word, e.g. "Disabled". Without restoreAction its rows are read only. */
		archivedLabel?: string;
		/** The page's `enhance`, for pages whose actions run on a backend. */
		enhance?: typeof formEnhance;
	} = $props();
</script>

<!-- Without JavaScript an open form shows in place of the list. -->
{#if sheet.hydrated || !sheet.open}
	<ul class="card">
		{#each items as item (item.id)}
			<li>
				<a class="item" href="?item={item.id}" onclick={(e) => sheet.pick(e, item.id)}>
					<span class="name">{item.name}</span>
					<span class="detail">{item.detail}</span>
					<span class="chev" aria-hidden="true">›</span>
				</a>
			</li>
		{/each}
		<li>
			<a class="addrow" href="?add=1" onclick={(e) => sheet.pick(e, null)}>{addLabel}</a>
		</li>
	</ul>

	{#if archived.length}
		<details>
			<summary>{archivedLabel} ({archived.length})</summary>
			<ul class="card">
				{#each archived as item (item.id)}
					<li class="archived">
						<span class="name">
							{#if archivedName}{@render archivedName(item)}{:else}{item.name}{/if}
						</span>
						{#if restoreAction}
							<form method="post" action="?/{restoreAction}" use:enhance={sheet.submit}>
								<input type="hidden" name="id" value={item.id} />
								<button
									type="submit"
									class="secondary"
									aria-label="Restore {item.name}"
									disabled={sheet.posting}
								>
									Restore
								</button>
							</form>
						{/if}
						{#if restoreAction && sheet.errorFor(restoreAction, 'label', item.id)}<p role="alert">
								{sheet.errorFor(restoreAction, 'label', item.id)}
							</p>{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/if}

<style>
	.card {
		list-style: none;
		margin: 0 0 0.75rem;
		padding: 0 0.8rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
	}
	.card > li {
		border-bottom: 1px solid var(--border);
	}
	.card > li:last-child {
		border-bottom: 0;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		color: var(--text);
		text-decoration: none;
	}
	.name {
		flex: none;
		max-width: 70%;
		overflow-wrap: anywhere;
	}
	.detail {
		flex: 1;
		min-width: 0;
		text-align: right;
		color: var(--text-dim);
	}
	.chev {
		color: var(--text-dim);
	}
	/* The faint italic add row that ends the list, like rc-addrow on a recipe. */
	.addrow {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		font-style: italic;
		text-decoration: none;
	}
	.addrow:hover,
	.addrow:focus-visible {
		color: var(--accent);
	}
	.archived {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.25rem 0;
	}
	summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		cursor: pointer;
	}
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
</style>
