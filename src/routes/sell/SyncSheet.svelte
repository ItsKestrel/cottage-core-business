<script lang="ts">
	import { onMount } from 'svelte';
	import { agoText, entrySummary, pillOf, waitingText } from '../../lib/offline/pill';
	import { discardEntry, retryEntry, seller, syncNow } from '../../lib/offline/seller.svelte';

	let {
		now,
		canDiscard,
		names,
		onclose
	}: {
		now: number;
		canDiscard: boolean;
		names: Map<string, string>;
		onclose: () => void;
	} = $props();

	const oldestAt = $derived(
		seller.entries.length ? Math.min(...seller.entries.map((e) => e.createdAt)) : null
	);
	const tone = $derived(
		pillOf({ connection: seller.connection, waiting: seller.entries.length, oldestAt, now }).tone
	);
	const rejected = $derived(seller.entries.filter((e) => e.state === 'rejected'));
	const lastSynced = $derived(
		seller.lastSyncedAt === null
			? null
			: new Date(seller.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
	);

	let insecure = $state(false);
	onMount(() => {
		insecure = !isSecureContext || !('serviceWorker' in navigator);
	});

	/** The entry whose Discard was tapped once: the next tap discards it. */
	let confirming = $state<string | null>(null);
	let busy = $state<string | null>(null);

	async function retry(id: string) {
		busy = id;
		try {
			await retryEntry(id);
		} finally {
			busy = null;
		}
	}
	// Only rejected entries are ever discarded: a pending one may be on its way to the server.
	async function discard(id: string) {
		if (confirming !== id) {
			confirming = id;
			return;
		}
		busy = id;
		try {
			await discardEntry(id);
		} finally {
			busy = null;
			confirming = null;
		}
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	onkeydown={(e) => e.key === 'Escape' && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sync-h">
		<h2 id="sync-h">Sync</h2>
		<p class="lead">{waitingText(seller.entries)}</p>
		{#if oldestAt !== null}<p>Oldest from {agoText(oldestAt, now)}</p>{/if}
		{#if lastSynced}<p>Last synced {lastSynced}</p>{/if}
		{#if tone === 'danger' && seller.entries.length}
			<p class="danger" role="alert">
				Connect soon: if this device is lost, sales that haven't synced are lost too.
			</p>
		{/if}
		{#if seller.connection === 'signed-out'}
			<p><a class="textlink" href="/login" data-sveltekit-reload>Sign in again to send these</a></p>
		{/if}
		{#if insecure}
			<p class="note">
				This address can't keep selling offline - it needs HTTPS. See HTTPS in the README.
			</p>
		{/if}

		{#if rejected.length}
			<h3>Couldn't save</h3>
			<ul class="rejected">
				{#each rejected as e (e.id)}
					<li>
						<p class="what">{entrySummary(e.op, names)}</p>
						{#if e.message}<p class="why">{e.message}</p>{/if}
						<div class="acts">
							<button type="button" disabled={busy === e.id} onclick={() => retry(e.id)}>
								Try again
							</button>
							{#if canDiscard}
								<button
									type="button"
									class="plain"
									disabled={busy === e.id}
									onclick={() => discard(e.id)}
								>
									{confirming === e.id ? "Discard - it won't be recorded" : 'Discard'}
								</button>
							{:else}
								<p class="ask">Ask someone with Money access to look at this</p>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}

		<div class="acts">
			<button type="button" disabled={seller.syncing} onclick={() => void syncNow()}>
				Sync now
			</button>
			<button type="button" class="plain" onclick={onclose}>Close</button>
		</div>
	</div>
</div>

<style>
	p {
		margin: 0.25rem 0;
	}
	.lead {
		font-weight: 600;
	}
	.danger {
		color: var(--danger);
		font-weight: 600;
	}
	.note {
		padding: 0.5rem 0.75rem;
		border-radius: 8px;
		background: var(--warn-soft);
	}
	h3 {
		margin: 1rem 0 0.25rem;
		font-size: 1rem;
	}
	.rejected {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rejected li {
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.what {
		font-weight: 600;
	}
	.why,
	.ask {
		color: var(--text-dim);
	}
	.ask {
		align-self: center;
		margin: 0;
	}
	/* The sheet, .acts and .plain come from the selling layout's sheet style. */
	button {
		min-height: 44px;
	}
</style>
