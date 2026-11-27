<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Errors show only next to the form that produced them.
	const errs = (action: string) =>
		(form && 'action' in form && form.action === action && 'fields' in form
			? (form.fields as Record<string, string>)
			: {}) as Record<string, string>;
	const saved = $derived(form && 'action' in form && form.action === 'event' && 'ok' in form);

	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	// svelte-ignore state_referenced_locally
	let eventId = $state(data.eventId ?? '');
	// svelte-ignore state_referenced_locally
	let reason = $state(
		form && 'values' in form ? ((form.values as Record<string, string>).reason ?? '') : ''
	);
	/** The form whose post is in flight; its button is disabled so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track = (name: string) => () => {
		pending = name;
		return async ({ update }: { update: (o: { reset: boolean }) => Promise<void> }) => {
			try {
				await update({ reset: false });
			} finally {
				pending = null;
			}
		};
	};
</script>

<svelte:head><title>Sale</title></svelte:head>

<p><a class="textlink" href="/sales">Back to Sales</a></p>
<h1>Sale · {data.totalText}</h1>
{#if data.voided}<p role="status"><strong>Voided: {data.voidReason}</strong></p>{/if}

<dl>
	<dt>When</dt>
	<dd>{data.when}</dd>
	<dt>Paid by</dt>
	<dd>{data.payment}</dd>
</dl>

<h2>Items</h2>
<ul class="lines">
	{#each data.lines as l (l.id)}
		<li>
			<strong>{l.qty} x {l.description}</strong>
			<span class="row"><span class="dim">List price</span><span>{l.listText} each</span></span>
			{#if l.discountText}
				<span class="row"><span class="dim">Discount</span><span>-{l.discountText}</span></span>
			{/if}
			<span class="row"><span class="dim">Charged</span><span>{l.chargedText}</span></span>
			<span class="row"><span class="dim">Tax</span><span>{l.taxText}</span></span>
			{#if l.costText}
				<span class="row"><span class="dim">Cost</span><span>{l.costText}</span></span>
			{/if}
		</li>
	{/each}
</ul>

<dl>
	<dt>Subtotal</dt>
	<dd>{data.subtotalText}</dd>
	{#if data.discountText}
		<dt>Discount</dt>
		<dd>-{data.discountText}</dd>
	{/if}
	{#if data.taxLabel}
		<dt>{data.taxLabel}</dt>
		<dd>{data.taxText}</dd>
	{/if}
	<dt>Total</dt>
	<dd>{data.totalText}</dd>
	<dt>Cost</dt>
	<dd>
		{data.costText}{#if data.costIncomplete}
			<span class="badge">Cost incomplete</span>{/if}
	</dd>
</dl>

<h2>Event</h2>
<form method="post" action="?/event" use:enhance={track('event')}>
	<label>
		Event
		<select name="eventId" bind:value={eventId}>
			<option value="">No event</option>
			{#each data.events as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
		</select>
	</label>
	{#if errs('event').event}<p role="alert">{errs('event').event}</p>{/if}
	{#if saved}<p role="status">Event changed. Prices and tax stay as recorded.</p>{/if}
	<button type="submit" disabled={!hydrated || pending === 'event'}>Change event</button>
</form>

{#if !data.voided}
	<details>
		<summary>Void this sale</summary>
		<form method="post" action="?/void" use:enhance={track('void')}>
			<!-- The submit button stays disabled until the page is live, so Enter cannot post a bare form. -->
			<label>
				Reason
				<input name="reason" required autocomplete="off" bind:value={reason} />
			</label>
			{#if errs('void').reason}<p role="alert">{errs('void').reason}</p>{/if}
			{#if errs('void').sale}<p role="alert">{errs('void').sale}</p>{/if}
			<button type="submit" disabled={!hydrated || pending === 'void'}>Void</button>
		</form>
	</details>
{/if}

<style>
	.lines {
		list-style: none;
		padding: 0;
	}
	.lines li {
		display: grid;
		gap: 0.15rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
		overflow-wrap: anywhere;
	}
	.row {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
	}
	dd {
		margin: 0 0 0.5rem;
	}
	summary {
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	select {
		width: 100%;
		max-width: 100%;
	}
</style>
