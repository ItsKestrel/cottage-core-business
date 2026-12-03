<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import ItemTiles from './ItemTiles.svelte';
	import { LOT_ACTIONS } from '../../../../lib/item-page';
	import type { PageData } from './$types';

	let {
		data,
		busy,
		lotErrs,
		failedLot,
		onsubmit,
		onlot
	}: {
		data: PageData;
		/** A lot post is in flight; the buttons wait for it. */
		busy: boolean;
		/** A lot's field errors from its last failed post, for one action. */
		lotErrs: (lotId: string, action: string) => Record<string, string>;
		/** The lot whose lot-action post last failed, if any. */
		failedLot: string | null;
		onsubmit: (action: string) => SubmitFunction;
		/** Opens the lot sheet in place; without JavaScript the row's link goes to `?sheet=lot` instead. */
		onlot: (e: MouseEvent, lotId: string) => void;
	} = $props();

	const made = $derived(data.made!);

	/** Errors a failed lot-action post gave for a lot (the lot sheet shows them for an open lot). */
	const actionMsgs = (lotId: string) => [
		...new Set(LOT_ACTIONS.flatMap((a) => Object.values(lotErrs(lotId, a))))
	];
	/**
	 * The lot a failed lot post named, when it is in neither list (voided): there is no sheet and no
	 * row, so its error shows here. A closed lot's error shows under its row instead.
	 */
	const goneMsgs = $derived(
		failedLot && ![...made.lots, ...made.closed].some((l) => l.id === failedLot)
			? actionMsgs(failedLot)
			: []
	);

	// A link to a closed lot (#lot-…) opens the fold so the lot shows; so does an Undo that failed.
	// svelte-ignore state_referenced_locally
	let closedOpen = $state(
		data.made!.closed.some(
			(l) => Object.keys(lotErrs(l.id, 'undoClose')).length > 0 || actionMsgs(l.id).length > 0
		)
	);
	onMount(() => {
		const showHashed = () => {
			const id = decodeURIComponent(location.hash.slice(1));
			if (!made.closed.some((l) => `lot-${l.id}` === id)) return;
			closedOpen = true;
			tick().then(() => document.getElementById(id)?.scrollIntoView());
		};
		showHashed();
		window.addEventListener('hashchange', showHashed);
		return () => window.removeEventListener('hashchange', showHashed);
	});
</script>

<ItemTiles {data} />
<p class="dim cost">{data.costExplanation}</p>

{#each goneMsgs as msg (msg)}
	<p role="alert">{msg}</p>
{/each}

<section class="card" aria-labelledby="open-lots-h">
	<h2 id="open-lots-h">Open lots</h2>
	{#if made.lots.length === 0}
		<p class="dim">None on hand.</p>
	{:else}
		<ul class="rows">
			{#each made.lots as l (l.id)}
				<li id="lot-{l.id}">
					<a class="row" href="?sheet=lot&lot={l.id}" onclick={(e) => onlot(e, l.id)}>
						<span class="what">
							<strong>{l.amountText}</strong>
							{#if l.kit}<span class="pill">Prep kit</span>{/if}
							<span class="dim">
								Made {l.date}{l.byName ? ` by ${l.byName}` : ''} &middot; {l.locationText}
							</span>
						</span>
						<span class="more" aria-hidden="true">&rsaquo;</span>
					</a>
					{#if l.sessionId}
						<a class="textlink session" href="/sessions/{l.sessionId}">View make session</a>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if made.closed.length}
	<details class="closed" bind:open={closedOpen}>
		<summary>Closed lots ({made.closed.length})</summary>
		<ul class="rows">
			{#each made.closed as l (l.id)}
				<li id="lot-{l.id}" class="closed-lot">
					<span>
						{l.madeText} - {l.status === 'returned' ? 'Returned' : 'Tossed or given away'}, made
						{l.byName ? `${l.date} by ${l.byName}` : l.date}
					</span>
					{#each [...Object.values(lotErrs(l.id, 'undoClose')), ...actionMsgs(l.id)] as msg (msg)}
						<p role="alert">{msg}</p>
					{/each}
					<details>
						<summary>Undo...</summary>
						<form method="post" action="?/undoClose" use:enhance={onsubmit('undoClose')}>
							<input type="hidden" name="lotId" value={l.id} />
							<label>
								Reason
								<input name="reason" autocomplete="off" />
							</label>
							<button type="submit" disabled={busy}>Undo</button>
						</form>
					</details>
				</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.rows {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.rows li {
		border-bottom: 1px solid var(--border);
	}
	.rows li:last-child {
		border-bottom: 0;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.35rem 0;
		color: var(--text);
		text-decoration: none;
	}
	.what {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.15rem 0.5rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.what .dim {
		flex-basis: 100%;
	}
	.more {
		color: var(--accent);
		font-size: 1.3rem;
	}
	.session {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 0.85rem;
	}
	.pill {
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		color: var(--text-dim);
		white-space: nowrap;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.cost {
		margin: -0.25rem 0 0.75rem;
	}
	.closed {
		margin-top: 0.75rem;
	}
	.closed-lot {
		padding: 0.35rem 0;
	}
	summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
		color: var(--accent);
		font-weight: 600;
	}
</style>
