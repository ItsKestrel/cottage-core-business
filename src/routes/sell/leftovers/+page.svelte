<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { enhance } from '../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../lib/backend/types';
	import { newId } from '../../../lib/new-id';
	import { freshAfterPending, waitingSalesText } from '../../../lib/offline/estimate';
	import { onSynced, seller } from '../../../lib/offline/seller.svelte';
	import { currentEvent, loadPick } from '../event.svelte';
	import { sellFlash } from '../flash.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	const OUTCOMES = [
		{ value: 'stock', label: 'Back to stock' },
		{ value: 'frozen', label: 'Freeze' },
		{ value: 'given_away', label: 'Give away' },
		{ value: 'tossed', label: 'Toss' }
	];
	const REASONS = ['Spoiled', 'Damaged', 'Expired', 'Other'];

	// The server's counts less what this device's sales still waiting to sync take.
	const rows = $derived(freshAfterPending(data.rows, seller.entries));
	const waiting = $derived(waitingSalesText(seller.entries));

	// Per product: how many (all by default), what happens to them, and why when tossed.
	let qty = $state<Record<string, string>>({});
	let outcome = $state<Record<string, string>>({});
	let reason = $state<Record<string, string>>({});
	/** Rows whose Qty was typed in. Until then it follows the count as the queue loads and syncs. */
	const typed = new Set<string>();
	$effect.pre(() => {
		for (const r of rows) {
			if (!typed.has(r.id)) qty[r.id] = String(r.fresh);
			outcome[r.id] ??= 'stock';
			reason[r.id] ??= 'Spoiled';
		}
	});

	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		loadPick();
		// Sales that just synced are in the server's counts once it reloads.
		return onSynced(() => void invalidateAll());
	});
	// Which event these leftovers belong to: this device's pick, sent with the form.
	const event = $derived(
		currentEvent(
			{
				events: data.events.map((e) => ({
					...e,
					tax: { mode: 'off' as const, rateBps: 0 },
					menu: []
				})),
				today: data.today,
				timezone: data.timezone,
				defaultTax: { mode: 'off', rateBps: 0 }
			},
			seller.entries
		).event
	);
	// Kept until a save succeeds, so a retry after a lost connection sends the same id.
	let saveId = $state(newId());
	let posting = $state(false);
	/** A save that never got an answer (no signal): the form and its id stay for a retry. */
	let notSaved = $state(false);
	const submit: SubmitFunction = () => {
		posting = true;
		notSaved = false;
		return async ({ update, result }) => {
			try {
				// A dropped connection must not open the error page and lose what was entered.
				if (result.type === 'error') {
					notSaved = true;
					return;
				}
				await update({ reset: false });
				// A failed save sends back a message; only a success gets a new id.
				if (result.type === 'success') {
					saveId = newId();
					sellFlash.text = 'Saved leftovers';
					await goto('/sell');
				}
			} finally {
				posting = false;
			}
		};
	};
</script>

<svelte:head><title>End of day</title></svelte:head>

<h1>End of day</h1>
<p class="dim">
	What happens to what is left{event ? ` from ${event.name}` : ''}? Back to stock changes nothing.
</p>

<form method="post" action="?/save" use:enhance={submit}>
	<!-- Enter must not save before the page is ready. -->
	{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
		></button>{/if}
	<input type="hidden" name="saveId" value={saveId} />
	<input type="hidden" name="eventId" value={event?.id ?? ''} />
	{#if notSaved}<p role="alert">Not saved - check the connection and try again</p>
	{:else if form && 'message' in form}<p role="alert">{form.message}</p>{/if}
	{#if waiting}<p class="warning">{waiting}</p>{/if}
	{#if rows.length === 0}
		<p>Nothing is left in fresh stock.</p>
	{/if}
	<ul class="rows">
		{#each rows as r (r.id)}
			<li>
				<div class="head">
					<b>{r.name}</b>
					<span class="dim">{r.fresh} fresh</span>
				</div>
				<div class="ctl">
					<label>
						Qty
						<input
							name="qty-{r.id}"
							bind:value={qty[r.id]}
							oninput={() => typed.add(r.id)}
							type="number"
							inputmode="numeric"
							min="0"
							max={r.fresh}
							step="1"
							autocomplete="off"
						/>
					</label>
					<label>
						Outcome
						<select name="outcome-{r.id}" bind:value={outcome[r.id]}>
							{#each OUTCOMES as o (o.value)}
								<option value={o.value}>{o.label}</option>
							{/each}
						</select>
					</label>
					{#if outcome[r.id] === 'tossed'}
						<label>
							Reason
							<select name="reason-{r.id}" bind:value={reason[r.id]}>
								{#each REASONS as why (why)}
									<option value={why}>{why}</option>
								{/each}
							</select>
						</label>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
	<div class="acts">
		<button type="submit" class="save" disabled={posting}>Save</button>
		<a class="back" href="/sell">Back to selling</a>
	</div>
</form>

<style>
	.dim {
		color: var(--text-dim);
		margin: 0.25rem 0 1rem;
	}
	.guard {
		display: none;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		padding: 0.6rem 0;
		border-bottom: 1px solid var(--border);
	}
	.head {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.head .dim {
		margin: 0;
	}
	.ctl {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 0.75rem;
		margin-top: 0.4rem;
	}
	.ctl label {
		margin: 0;
		flex: 1 1 7rem;
	}
	.ctl input,
	.ctl select {
		width: 100%;
		min-height: 44px;
		box-sizing: border-box;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		margin-top: 1rem;
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
