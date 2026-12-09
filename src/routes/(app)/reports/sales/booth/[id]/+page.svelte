<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '../../../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../../../lib/backend/types';
	import type { PageProps } from './$types';
	import Sheet from '../../../../../../lib/components/Sheet.svelte';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	// Errors show only next to the form that produced them.
	const errs = (action: string) =>
		(form && 'action' in form && form.action === action && 'fields' in form
			? (form.fields as Record<string, string>)
			: {}) as Record<string, string>;
	const saved = $derived(form && 'action' in form && form.action === 'event' && 'ok' in form);
	const kept = (action: string) =>
		form && 'action' in form && form.action === action && 'values' in form
			? ((form.values as Record<string, string>).reason ?? '')
			: '';

	// A failed save or void keeps its sheet open with the error inside.
	const failed = (action: string) => Object.keys(errs(action)).length > 0;
	let voidOpen = $state(failed('void'));
	let eventOpen = $state(failed('event'));
	$effect(() => {
		if (failed('void')) untrack(() => (voidOpen = true));
		if (failed('event')) untrack(() => (eventOpen = true));
	});
	/** The form whose post is in flight; its button is disabled so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track = (name: string, close: () => void) => () => {
		pending = name;
		return async ({
			update,
			result
		}: {
			update: (o: { reset: boolean }) => Promise<void>;
			result: { type: string };
		}) => {
			try {
				await update({ reset: false });
				if (result.type === 'success') close();
			} finally {
				pending = null;
			}
		};
	};
	// svelte-ignore state_referenced_locally
	let eventId = $state(data.eventId ?? '');
</script>

<svelte:head><title>Sale</title></svelte:head>

<p><a class="textlink" href={data.backHref}>&larr; Booth sales</a></p>

<div class="head">
	<div class="title">
		<h1>Sale · {data.totalText}</h1>
		<span class="dim">{data.subtitle}</span>
	</div>
	<span class="grow"></span>
	{#if !data.voided}
		<button type="button" class="alt" onclick={() => (eventOpen = true)}>Change event</button>
		<button type="button" class="alt danger" onclick={() => (voidOpen = true)}>Void</button>
	{/if}
</div>

{#if saved}<p role="status">Event changed. Prices and tax stay as recorded.</p>{/if}
{#if data.voided}<p role="status"><strong>Voided: {data.voidReason}</strong></p>{/if}

<div class="sale" class:voided={data.voided}>
	<div class="tiles">
		{#each data.tiles as t (t.label)}
			<div class="tile">
				<div class="l">{t.label}</div>
				<div class="v">{t.value}</div>
				{#if t.sub || t.pill}
					<div class="s">
						{#if t.sub}{t.sub}{/if}
						{#if t.pill}<span class="pill">{t.pill}</span>{/if}
					</div>
				{/if}
			</div>
		{/each}
	</div>

	<section class="card" aria-labelledby="items-h">
		<h2 id="items-h">Items</h2>
		<table class="lines">
			<thead>
				<tr>
					<th>Item</th>
					<th class="n">Qty</th>
					<th class="n">Price</th>
					<th class="n">Discount</th>
					<th class="n">Charged</th>
					<th class="n">Cost</th>
				</tr>
			</thead>
			<tbody>
				{#each data.lines as l (l.id)}
					<tr>
						<td class="item">{l.description}</td>
						<td class="n" data-label="Qty">{l.qty}</td>
						<td class="n" data-label="Price">{l.priceText}</td>
						<td class="n dim" data-label="Discount">{l.discountText}</td>
						<td class="n" data-label="Charged">{l.chargedText}</td>
						<td class="n dim" data-label="Cost">{l.costText}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<dl class="totals">
			<div>
				<dt>Subtotal</dt>
				<dd>{data.subtotalText}</dd>
			</div>
			{#if data.discountText}<div>
					<dt>Discount</dt>
					<dd>{data.discountText}</dd>
				</div>{/if}
			{#if data.taxLabel}<div>
					<dt>{data.taxLabel}</dt>
					<dd>{data.taxText}</dd>
				</div>{/if}
			<div class="total">
				<dt>Total</dt>
				<dd>{data.totalText}</dd>
			</div>
		</dl>
	</section>
</div>

{#if !data.voided}
	<noscript>
		<h2>Event</h2>
		<form method="post" action="?/event">
			<label>
				Event
				<select name="eventId">
					<option value="">No event</option>
					{#each data.events as e (e.id)}
						<option value={e.id} selected={e.id === data.eventId}>{e.name}</option>
					{/each}
				</select>
			</label>
			<button type="submit">Change event</button>
		</form>
		<h2>Void this sale</h2>
		<form method="post" action="?/void">
			<label>Reason <input name="reason" required autocomplete="off" /></label>
			<button type="submit">Void sale</button>
		</form>
	</noscript>

	<Sheet title="Change event" open={eventOpen} onclose={() => (eventOpen = false)}>
		<form method="post" action="?/event" use:enhance={track('event', () => (eventOpen = false))}>
			<label>
				Event
				<select name="eventId" bind:value={eventId}>
					<option value="">No event</option>
					{#each data.events as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
				</select>
			</label>
			<p class="dim">Prices and tax stay as recorded</p>
			{#if errs('event').event}<p role="alert">{errs('event').event}</p>{/if}
			<button type="submit" disabled={pending === 'event'}>Save</button>
			<button type="button" class="alt" onclick={() => (eventOpen = false)}>Cancel</button>
		</form>
	</Sheet>

	<Sheet title="Void this sale?" open={voidOpen} onclose={() => (voidOpen = false)}>
		<form method="post" action="?/void" use:enhance={track('void', () => (voidOpen = false))}>
			<p class="dim">The items go back into stock. The sale stays listed, crossed out.</p>
			<label>
				Reason
				<input
					name="reason"
					aria-required="true"
					autocomplete="off"
					placeholder="e.g. rang it up twice"
					value={kept('void')}
				/>
			</label>
			{#if errs('void').reason}<p role="alert">{errs('void').reason}</p>{/if}
			{#if errs('void').sale}<p role="alert">{errs('void').sale}</p>{/if}
			<button type="submit" class="danger-fill" disabled={pending === 'void'}>Void sale</button>
			<button type="button" class="alt" onclick={() => (voidOpen = false)}>Cancel</button>
		</form>
	</Sheet>
{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1rem;
	}
	.title {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.title h1 {
		margin: 0;
	}
	.grow {
		flex: 1;
	}
	.alt {
		background: transparent;
		color: var(--accent);
		border: 1px solid var(--accent);
	}
	.danger {
		color: var(--danger);
		border-color: var(--danger);
	}
	.danger-fill {
		background: var(--danger);
		border-color: var(--danger);
		color: var(--bg);
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.pill {
		display: inline-block;
		margin-left: 0.4rem;
		padding: 0 0.45rem;
		border-radius: 999px;
		background: var(--warn);
		color: var(--bg);
		font-size: 0.7rem;
	}
	.sale.voided {
		opacity: 0.55;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
		gap: 0.6rem;
		margin: 0.75rem 0;
	}
	.tile {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		background: var(--bg);
	}
	.tile .l,
	.tile .s {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.tile .v {
		font-size: 1.4rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
	}
	.card h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.lines {
		width: 100%;
		border-collapse: collapse;
	}
	.lines th {
		text-align: left;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-dim);
	}
	.lines th,
	.lines td {
		padding: 0.3rem 0.4rem;
		border-bottom: 1px solid var(--border);
	}
	.lines .n {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.lines .item {
		overflow-wrap: anywhere;
	}
	.totals {
		margin: 0.6rem 0 0 auto;
		max-width: 16rem;
	}
	.totals div {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.15rem 0;
	}
	.totals dt {
		color: var(--text-dim);
	}
	.totals dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
	}
	.totals .total {
		font-weight: 700;
	}
	.totals .total dt {
		color: inherit;
	}
	select {
		width: 100%;
		max-width: 100%;
	}
	@media (max-width: 600px) {
		.lines thead {
			position: absolute;
			left: -9999px;
		}
		.lines,
		.lines tbody,
		.lines tr {
			display: block;
		}
		.lines tr {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0.1rem 0.75rem;
			padding: 0.4rem 0;
			border-bottom: 1px solid var(--border);
		}
		.lines td {
			border: 0;
			padding: 0;
			display: flex;
			justify-content: space-between;
			gap: 0.5rem;
		}
		.lines td.item {
			grid-column: 1 / -1;
			font-weight: 600;
		}
		.lines td[data-label]::before {
			content: attr(data-label);
			color: var(--text-dim);
			font-size: 0.8rem;
		}
		.totals {
			max-width: none;
		}
	}
</style>
