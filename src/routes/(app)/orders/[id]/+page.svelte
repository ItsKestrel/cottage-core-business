<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from '../../../../lib/toast.svelte';
	import ExtrasCard from './ExtrasCard.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	const o = $derived(data.order);
	const c = $derived(data.customer);
	const editHref = (step: string) => `/orders/${o.id}/edit?step=${step}`;
	const tabs = [
		{ id: 'overview', label: 'Overview' },
		{ id: 'kitchen', label: 'Kitchen' },
		{ id: 'payments', label: 'Payments' }
	] as const;
	const tabHref = (t: string) =>
		t === 'overview' ? `/orders/${o.id}` : `/orders/${o.id}?tab=${t}`;

	let hydrated = $state(false);
	// Back from Make: say what was stored once, then drop ?made= so a reload doesn't repeat it.
	onMount(() => {
		hydrated = true;
		if (data.packed) {
			toast.show(
				data.packed.warnings.length
					? { message: data.packed.message, details: data.packed.warnings, tone: 'warning' }
					: { message: data.packed.message, tone: 'info' }
			);
		}
		const stored = data.stored;
		if (!stored) return;
		toast.show(
			stored.warnings.length
				? { message: stored.message, details: stored.warnings, tone: 'warning' }
				: { message: stored.message, tone: 'info' }
		);
		const url = new URL(page.url.href);
		url.searchParams.delete('made');
		goto(url, { state: page.state, shallow: true, replace: true });
	});
	let posting = $state<string | null>(null);
	const send =
		(what: string): SubmitFunction =>
		() => {
			posting = what;
			return async ({ update, result, formElement }) => {
				try {
					await update({ reset: false });
					// A refused change leaves the Set aside box as the server has it.
					if (result.type === 'failure') {
						const box = formElement.querySelector<HTMLInputElement>('input[type="checkbox"]');
						if (box)
							box.checked =
								formElement.querySelector<HTMLInputElement>('[name="qty"]')?.value === '0';
					}
				} finally {
					posting = null;
				}
			};
		};
	// Closes the cancel sheet once the order is cancelled, so reopening it later doesn't bring it back.
	const sendCancel: SubmitFunction = () => {
		posting = 'cancel';
		return async ({ update, result }) => {
			try {
				await update({ reset: false });
				if (result.type === 'success') cancelling = false;
			} finally {
				posting = null;
			}
		};
	};
	// Closes the Picked up sheet once it is done.
	const sendPickup: SubmitFunction = () => {
		posting = 'pickup';
		return async ({ update, result }) => {
			try {
				await update({ reset: false });
				if (result.type === 'success') pickingUp = false;
			} finally {
				posting = null;
			}
		};
	};
	let pickingUp = $state(false);
	// The status a picked-up order is being moved back to, while its confirm sheet is open.
	let movingBack = $state<string | null>(null);
	const sendMoveBack: SubmitFunction = () => {
		posting = 'status';
		return async ({ update, result }) => {
			try {
				await update({ reset: false });
				if (result.type === 'success') movingBack = null;
			} finally {
				posting = null;
			}
		};
	};
	const k = $derived(data.kitchen);
	// The batches boxes, refilled from the page data after each save.
	let typedBatches = $state<Record<string, string>>({});
	$effect.pre(() => {
		typedBatches = Object.fromEntries(k.recipes.map((r) => [r.recipeId, r.batches]));
	});
	const pay = $derived(data.pay);
	// The payment form, refilled from the page data after each save.
	let payAmount = $state('');
	let payKind = $state<'deposit' | 'payment' | 'refund'>('deposit');
	let payTypeId = $state('');
	let payDate = $state('');
	$effect.pre(() => {
		payAmount = pay.amount;
		payKind = pay.kind;
		payTypeId = pay.defaultTypeId;
		payDate = pay.today;
	});
	const KINDS = [
		{ value: 'deposit', text: 'Deposit' },
		{ value: 'payment', text: 'Payment' },
		{ value: 'refund', text: 'Refund' }
	] as const;
	let payShown = $derived(payAmount.trim() === '' ? '' : payAmount.trim().replace(/^\$/, ''));
	// Cancel order and Void payment sheets.
	let cancelling = $state(false);
	let refundAmount = $state('');
	let refundTypeId = $state('');
	let voiding = $state<string | null>(null);
	let voidReason = $state('');
	function openCancel() {
		refundAmount = pay.refundAmount;
		refundTypeId = pay.defaultTypeId;
		cancelling = true;
	}
	const notice = $derived(
		form && 'notice' in form
			? form.notice
			: form && 'message' in form
				? form.message
				: form && 'fields' in form && form.fields
					? Object.values(form.fields).join(' ')
					: null
	);
</script>

<svelte:head><title>{o.title}</title></svelte:head>

<div class="order-head">
	<h1>{o.title}</h1>
	<span class="status {o.status}">{o.statusText}</span>
	{#if o.overdue}<span class="overdue">Overdue</span>{/if}
	<span class="dim when">{o.dueText}</span>
	<span class="grow"></span>
	<span class="bal">{o.balanceText}</span>
</div>
{#if o.takenText}<p class="dim">{o.takenText}</p>{/if}

<nav class="tabs" aria-label="Order">
	{#each tabs as t (t.id)}
		<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>
			{t.label}
			{#if t.id === 'kitchen' && k.shortCount > 0}
				<span class="badge">{k.shortCount}<span class="wide">&nbsp;short</span></span>
			{/if}
		</a>
	{/each}
</nav>

{#if notice}<p class="warning" role="status">{notice}</p>{/if}

{#if data.tab === 'overview'}
	<div class="overview" data-hydrated={hydrated ? 'true' : undefined}>
		<div class="col">
			<section class="card" aria-labelledby="items-h">
				<h2 id="items-h">
					Items
					{#if o.status !== 'picked_up' && o.status !== 'cancelled'}
						<a class="edit textlink" href={editHref('items')}>Edit</a>
					{/if}
				</h2>
				{#each o.lines as l (l.id)}
					{@const full = l.setAsideQty >= l.qty}
					{@const locked = !o.open || !hydrated || posting !== null}
					<div class="item">
						<div class="head">
							<span>
								{l.text}{#if l.custom}&nbsp;<span class="dim">custom</span>{/if}
							</span>
							<span>{l.amountText}</span>
						</div>
						{#if l.stockText}<div class="dim">{l.stockText}</div>{/if}
						{#if l.packHref}
							<div class="pack">
								<span class="dim">Can pack {l.packUpTo} from finished stock</span>
								<a class="btn alt" href={l.packHref}>
									Pack for this order<span class="sr">&nbsp;{l.description}</span>
								</a>
							</div>
						{/if}
						{#if l.warnText}<div class="warning-text">{l.warnText}</div>{/if}
						<div class="aside">
							<form method="post" action="?/setAside" use:enhance={send('aside')}>
								<input type="hidden" name="lineId" value={l.id} />
								<input type="hidden" name="qty" value={full ? 0 : l.qty} />
								<label class="check">
									<input
										type="checkbox"
										checked={full}
										disabled={locked}
										onchange={(e) => e.currentTarget.form?.requestSubmit()}
									/>
									<span class="box" aria-hidden="true"></span>
									Set aside<span class="sr">&nbsp;{l.description}</span>
								</label>
							</form>
							{#if l.qty > 1}
								<form class="stepper" method="post" action="?/setAside" use:enhance={send('aside')}>
									<input type="hidden" name="lineId" value={l.id} />
									<button
										type="submit"
										class="btn alt"
										name="qty"
										value={l.setAsideQty - 1}
										disabled={locked || l.setAsideQty <= 0}
									>
										−<span class="sr">&nbsp;Set aside one fewer {l.description}</span>
									</button>
									{#if l.setAsideQty > 0 && !full}
										<span class="of">{l.setAsideQty} of {l.qty}</span>
									{/if}
									<button
										type="submit"
										class="btn alt"
										name="qty"
										value={l.setAsideQty + 1}
										disabled={locked || full}
									>
										+<span class="sr">&nbsp;Set aside one more {l.description}</span>
									</button>
								</form>
							{/if}
						</div>
					</div>
				{:else}
					<p class="warning">This order has no items yet</p>
				{/each}
				{#if o.discountText}
					<div class="ln dim"><span>{o.discountLabel}</span><span>{o.discountText}</span></div>
				{/if}
				{#if o.taxText}
					<div class="ln dim"><span>{o.taxText.label}</span><span>{o.taxText.amount}</span></div>
				{/if}
				<div class="ln"><b>Total</b><b>{o.totalText}</b></div>
			</section>
			<section class="card" aria-labelledby="notes-h">
				<h2 id="notes-h">
					Notes
					{#if o.status !== 'cancelled'}
						<a class="edit textlink" href={editHref('review')}>Edit</a>
					{/if}
				</h2>
				{#if o.notes}<p class="text">{o.notes}</p>{:else}<p class="dim">No notes</p>{/if}
			</section>
		</div>
		<div class="col">
			<section class="card" aria-labelledby="customer-h">
				<h2 id="customer-h">
					Customer
					{#if o.status !== 'cancelled'}
						<a class="edit textlink" href={editHref('customer')}>Edit</a>
					{/if}
				</h2>
				<div>
					<b>{c.name}</b>{#if c.phone}&nbsp;· {c.phone}{/if}{#if c.email}&nbsp;· {c.email}{/if}
				</div>
				<div class="dim">{c.about}</div>
			</section>
			<section class="card" aria-labelledby="due-h">
				<h2 id="due-h">
					Due
					{#if o.status !== 'cancelled'}
						<a class="edit textlink" href={editHref('when')}>Edit</a>
					{/if}
				</h2>
				<div>{o.dueText}</div>
				<div class="dim">{o.daysAway}{o.dueNote ? ` · ${o.dueNote}` : ''}</div>
			</section>
			{#if data.profit}
				<section class="card" aria-labelledby="profit-h">
					<h2 id="profit-h">{data.profit.title}</h2>
					<div class="ln"><span>Sales</span><span>{data.profit.salesText}</span></div>
					{#if data.profit.refundsText}
						<div class="ln"><span>Refunds</span><span>{data.profit.refundsText}</span></div>
					{/if}
					<div class="ln">
						<span>
							Cost of goods sold{#if data.profit.costsMissing}*{/if}
						</span>
						<span>{data.profit.cogsText}</span>
					</div>
					<div class="ln"><span>Expenses</span><span>{data.profit.expensesText}</span></div>
					<div class="ln"><b>Order profit</b><b>{data.profit.profitText}</b></div>
					{#if data.profit.estimate}
						<p class="dim">Uses today's costs. Final once picked up.</p>
					{/if}
					{#if data.profit.missingText}<p class="dim">{data.profit.missingText}</p>{/if}
				</section>
			{/if}
			<section class="card" aria-labelledby="status-h">
				<h2 id="status-h">Status</h2>
				<form method="post" action="?/status" use:enhance={send('status')}>
					{#each data.statuses as s (s.value)}
						{#if o.status === 'picked_up'}
							<!-- Moving back puts stock back: it asks first. -->
							<button
								type="button"
								class="chip"
								aria-pressed="false"
								disabled={!hydrated || posting !== null}
								onclick={() => (movingBack = s.value)}
							>
								{s.text}
							</button>
						{:else}
							<button
								type="submit"
								name="status"
								value={s.value}
								class="chip"
								aria-pressed={o.status === s.value}
								disabled={posting !== null}
							>
								{s.text}
							</button>
						{/if}
					{/each}
				</form>
				<p class="dim">
					{#if o.open}Moves on its own when you Make for this order; you can set it any time.{:else if o.status === 'picked_up'}To
						move it back, tap a status. Its items go back in stock.{:else}This order is cancelled.
						Tap a status to reopen it.{/if}
				</p>
			</section>
		</div>
	</div>

	{#if o.open}
		<div class="foot">
			<button
				type="button"
				class="btn warn"
				disabled={!hydrated || posting !== null}
				onclick={openCancel}
			>
				Cancel order
			</button>
			<span class="grow"></span>
			<button
				type="button"
				class="btn big"
				disabled={!hydrated || posting !== null}
				onclick={() => (pickingUp = true)}
			>
				{data.pickup.doneText}
			</button>
		</div>
	{/if}
{:else if data.tab === 'kitchen'}
	<div class="kitchen">
		<section class="card full" aria-labelledby="batches-h">
			<h2 id="batches-h">Batches</h2>
			{#each k.recipes as r (r.recipeId)}
				<form class="ln batch" method="post" action="?/batches" use:enhance={send('batches')}>
					<input type="hidden" name="recipeId" value={r.recipeId} />
					<span class="what">
						<b>{r.recipeName}</b><br />
						<span class={r.unknownSize ? 'warning-text' : 'dim'}>{r.text}</span>
					</span>
					<label class="dim" for="batches-{r.recipeId}">batches</label>
					<input
						id="batches-{r.recipeId}"
						class="batches"
						name="batches"
						inputmode="decimal"
						autocomplete="off"
						aria-label="Batches of {r.recipeName}"
						bind:value={typedBatches[r.recipeId]}
						disabled={!o.open || posting !== null}
						onchange={(e) => e.currentTarget.form?.requestSubmit()}
					/>
					{#if r.madeText}
						<span class="status {r.covered ? 'ready' : 'prepping'}">{r.madeText}</span>
					{/if}
					{#if o.open}
						<a class="btn make {r.covered ? 'alt' : ''}" href={r.makeHref}>
							Make<span class="sr">&nbsp;{r.recipeName}</span>
						</a>
					{/if}
				</form>
			{:else}
				{#if k.allSetAside}
					<p>Everything is set aside.</p>
				{:else}
					<p class="dim">Nothing on this order is made from a recipe</p>
				{/if}
			{/each}
			{#if k.recipes.length}
				<p class="dim">
					Make opens the recipe for this order at that many batches. Type 1.5 for a different
					amount; clear it to go back to whole batches.
				</p>
			{/if}
		</section>
		<section class="card" aria-labelledby="ingredients-h">
			<h2 id="ingredients-h">Ingredients still to use</h2>
			{#each k.ingredients as i (i.itemId)}
				<div class="ln">
					<span>{i.itemName}</span>
					{#if i.shortText}
						<span class="short">{i.shortText}</span>
					{:else}
						<span class="dim">{i.amountText} · have {i.onHandText}</span>
					{/if}
				</div>
			{:else}
				<p class="dim">No ingredients to use</p>
			{/each}
			{#each k.warnings as w (w)}
				<p class="warning-text">{w}</p>
			{/each}
			{#if k.shortCount > 0}
				<p class="dim">
					<a class="textlink" href="/inventory/shopping">Shopping list</a> has the short ones
				</p>
			{/if}
		</section>
		<ExtrasCard extras={k.extras} choices={k.extraChoices} open={o.open} {form} />
		<section class="card" aria-labelledby="made-h">
			<h2 id="made-h">Made for this order</h2>
			{#each k.made as m (m.id)}
				<div class="ln" class:dim={m.voided}>
					<span>
						{m.text}{#if m.voided}&nbsp;· Voided{/if}
					</span>
					<a class="textlink open" href="/sessions/{m.id}">Open</a>
				</div>
			{:else}
				<p class="dim">Nothing made for it yet</p>
			{/each}
			<p class="dim">
				Packaging into boxes is on <a class="textlink" href="/package">Package</a>, as usual
			</p>
		</section>
	</div>
{:else}
	<div class="kitchen" data-hydrated={hydrated ? 'true' : undefined}>
		<section class="card" aria-labelledby="pay-list-h">
			<h2 id="pay-list-h">Payments</h2>
			<div class="ln"><span>Order total</span><b>{pay.totalText}</b></div>
			{#each pay.rows as p (p.id)}
				<div class="ln" class:dim={p.voided}>
					<span>
						{#if p.voided}<s>{p.text}</s>&nbsp;· Voided{p.voidReason
								? ` (${p.voidReason})`
								: ''}{:else}{p.text}{/if}
					</span>
					<span>
						{#if p.voided}<s>{p.amountText}</s>{:else}{p.amountText}
							<button
								type="button"
								class="textlink void"
								disabled={posting !== null}
								onclick={() => {
									voiding = p.id;
									voidReason = '';
								}}
							>
								Void<span class="sr">&nbsp;payment {p.text}</span>
							</button>{/if}
					</span>
				</div>
			{:else}
				<p class="dim">Nothing paid yet</p>
			{/each}
			<div class="ln"><span>Paid so far</span><span>{pay.paidText}</span></div>
			<div class="ln big" class:over={pay.balanceCents < 0}>
				<b>{pay.balanceLabel}</b><b>{pay.balanceText}</b>
			</div>
		</section>
		<section class="card" aria-labelledby="pay-form-h">
			<h2 id="pay-form-h">Record a payment</h2>
			<form method="post" action="?tab=payments&/pay" use:enhance={send('pay')}>
				<div class="two">
					<label>
						<span class="lbl">Amount</span>
						<input name="amount" inputmode="decimal" autocomplete="off" bind:value={payAmount} />
					</label>
					<label>
						<span class="lbl">Date</span>
						<input name="paidOn" type="date" max={pay.today} bind:value={payDate} />
					</label>
				</div>
				<div class="lbl">Kind</div>
				<div class="chips" role="group" aria-label="Kind">
					{#each KINDS as k (k.value)}
						<button
							type="button"
							class="chip"
							aria-pressed={payKind === k.value}
							onclick={() => (payKind = k.value)}
						>
							{k.text}
						</button>
					{/each}
				</div>
				<div class="lbl">How they paid</div>
				<div class="chips" role="group" aria-label="How they paid">
					{#each pay.types as t (t.id)}
						<button
							type="button"
							class="chip"
							aria-pressed={payTypeId === t.id}
							onclick={() => (payTypeId = t.id)}
						>
							{t.label}
						</button>
					{/each}
				</div>
				<input type="hidden" name="kind" value={payKind} />
				<input type="hidden" name="paymentTypeId" value={payTypeId} />
				<button type="submit" class="btn big" disabled={posting !== null}>
					Record ${payShown || '0.00'}
				</button>
			</form>
		</section>
	</div>
	<p class="dim">
		Each payment counts as money in on the day it's received. The balance updates if the order
		changes.
	</p>
{/if}

{#if cancelling && o.open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (cancelling = false)}
		onkeydown={(e) => e.key === 'Escape' && (cancelling = false)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="cancel-h">
			{#if o.paidCents > 0}
				<form method="post" action="?/cancel" use:enhance={sendCancel}>
					<!-- Enter in the amount box means Cancel and refund. -->
					<button
						type="submit"
						name="refund"
						value="yes"
						class="sr"
						tabindex="-1"
						aria-hidden="true"
						disabled={posting !== null}
					>
						Cancel and refund
					</button>
					<h2 id="cancel-h">Cancel {o.title}?</h2>
					<p>{pay.refundText} has been paid. Record a refund?</p>
					{#if notice}<p class="warning" role="status">{notice}</p>{/if}
					<div class="two">
						<label>
							<span class="lbl">Refund</span>
							<input
								name="amount"
								inputmode="decimal"
								autocomplete="off"
								bind:value={refundAmount}
							/>
						</label>
						<label>
							<span class="lbl">How</span>
							<select name="paymentTypeId" bind:value={refundTypeId}>
								{#each pay.types as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
							</select>
						</label>
					</div>
					<div class="acts">
						<button type="button" class="btn alt" onclick={() => (cancelling = false)}>
							Keep order
						</button>
						<span class="grow"></span>
						<button type="submit" class="btn alt" disabled={posting !== null}>
							Cancel without refund
						</button>
						<button type="submit" name="refund" value="yes" class="btn" disabled={posting !== null}>
							Cancel and refund
						</button>
					</div>
				</form>
			{:else}
				<form method="post" action="?/cancel" use:enhance={sendCancel}>
					<h2 id="cancel-h">Cancel {o.title}?</h2>
					{#if notice}<p class="warning" role="status">{notice}</p>{/if}
					<div class="acts">
						<button type="button" class="btn alt" onclick={() => (cancelling = false)}>
							Keep order
						</button>
						<span class="grow"></span>
						<button type="submit" class="btn warn" disabled={posting !== null}>Cancel order</button>
					</div>
				</form>
			{/if}
		</div>
	</div>
{/if}

{#if pickingUp && o.open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (pickingUp = false)}
		onkeydown={(e) => e.key === 'Escape' && (pickingUp = false)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pickup-h">
			<form method="post" action="?/pickup" use:enhance={sendPickup}>
				<h2 id="pickup-h">Mark {o.title} {data.pickup.doneText.toLowerCase()}?</h2>
				{#if data.pickup.shortages.length}
					<div class="warning" role="status">
						{data.pickup.shortages.join('. ')}. Package them first, or pick up anyway.
					</div>
				{/if}
				{#if notice}<p class="warning" role="status">{notice}</p>{/if}
				<div class="ln big">
					<b>{pay.balanceLabel}</b><b>{pay.balanceText}</b>
				</div>
				<div class="acts">
					{#if pay.balanceCents > 0}
						<a class="btn alt" href={tabHref('payments')}>Take {pay.balanceText} first</a>
					{/if}
					<span class="grow"></span>
					<button type="button" class="btn alt" onclick={() => (pickingUp = false)}>Back</button>
					<button type="submit" class="btn" disabled={posting !== null}>
						{data.pickup.doneText}
					</button>
				</div>
				<p class="dim">This takes the items out of stock. You can move it back later.</p>
			</form>
		</div>
	</div>
{/if}

{#if movingBack && o.status === 'picked_up'}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (movingBack = null)}
		onkeydown={(e) => e.key === 'Escape' && (movingBack = null)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="back-h">
			<form method="post" action="?/status" use:enhance={sendMoveBack}>
				<h2 id="back-h">Move {o.title} back?</h2>
				<p>Its items go back in stock and its cost is cleared.</p>
				{#if notice}<p class="warning" role="status">{notice}</p>{/if}
				<input type="hidden" name="status" value={movingBack} />
				<div class="acts">
					<button type="button" class="btn alt" onclick={() => (movingBack = null)}>
						Keep it picked up
					</button>
					<span class="grow"></span>
					<button type="submit" class="btn" disabled={posting !== null}>Move back</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if voiding}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (voiding = null)}
		onkeydown={(e) => e.key === 'Escape' && (voiding = null)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="void-h">
			<form
				method="post"
				action="?tab=payments&/voidPayment"
				use:enhance={() => {
					posting = 'void';
					return async ({ update, result }) => {
						try {
							await update({ reset: false });
							if (result.type === 'success') voiding = null;
						} finally {
							posting = null;
						}
					};
				}}
			>
				<h2 id="void-h">Void this payment?</h2>
				<input type="hidden" name="id" value={voiding} />
				<label>
					<span class="lbl">Why</span>
					<input name="reason" autocomplete="off" bind:value={voidReason} />
				</label>
				{#if notice}<p class="warning" role="status">{notice}</p>{/if}
				<div class="acts">
					<button type="button" class="btn alt" onclick={() => (voiding = null)}>Back</button>
					<span class="grow"></span>
					<button type="submit" class="btn warn" disabled={posting !== null || !voidReason.trim()}>
						Void payment
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<style>
	.order-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
	}
	.order-head h1 {
		margin: 0;
		font-size: 1.4rem;
		overflow-wrap: anywhere;
	}
	.grow {
		flex: 1;
	}
	.bal {
		font-weight: 800;
		font-size: 1.1rem;
		white-space: nowrap;
	}
	.tabs {
		display: flex;
		gap: 0.25rem;
		margin: 0.75rem 0 1rem;
		border-bottom: 1px solid var(--border);
	}
	.tabs a {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		color: var(--text-dim);
		font-weight: 700;
		text-decoration: none;
		border-bottom: 3px solid transparent;
	}
	.tabs a[aria-current='page'] {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}
	.badge {
		margin-left: 0.35rem;
		padding: 0.05rem 0.45rem;
		border-radius: 999px;
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 0.75rem;
		font-weight: 800;
	}
	.kitchen {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: flex-start;
	}
	.kitchen .card {
		flex: 1 1 18rem;
		min-width: 0;
	}
	.kitchen .card.full {
		flex-basis: 100%;
	}
	.batch {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
	}
	.batch .what {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.batch .batches {
		width: 4.5rem;
		min-height: 44px;
		text-align: center;
	}
	.batch .make {
		min-height: 44px;
		white-space: nowrap;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	.open {
		min-height: 44px;
		display: inline-flex;
		align-items: center;
	}
	.short {
		color: var(--warn);
		font-weight: 700;
		white-space: nowrap;
	}
	.warning-text {
		color: var(--warn);
	}
	.overview {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: flex-start;
	}
	.col {
		flex: 1 1 18rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.card p {
		margin: 0.25rem 0;
	}
	/* An item row: the line, its stock, and what is set aside for it. */
	.item {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
	}
	.item .head {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.item .pack {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 0.5rem;
	}
	.aside {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1rem;
	}
	.aside form {
		margin: 0;
	}
	/* The checkbox covers its label, so the whole 44px label is the target; .box draws it. */
	.check {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		padding-right: 0.25rem;
		cursor: pointer;
	}
	.check input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.check .box {
		display: inline-grid;
		place-items: center;
		width: 1.35rem;
		height: 1.35rem;
		box-sizing: border-box;
		border: 2px solid var(--text-dim);
		border-radius: 4px;
		background: var(--bg);
	}
	.check:has(input:checked) .box {
		border-color: var(--accent);
		background: var(--accent);
	}
	.check:has(input:checked) .box::after {
		content: '✓';
		color: var(--accent-text);
		font-weight: 800;
		font-size: 0.9rem;
		line-height: 1;
	}
	.check:has(input:focus-visible) .box {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
	.check:has(input:disabled) {
		opacity: 0.6;
		cursor: default;
	}
	.check input:disabled {
		cursor: default;
	}
	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.stepper .btn {
		min-width: 44px;
		padding: 0 0.6rem;
		font-size: 1.1rem;
	}
	.of {
		white-space: nowrap;
	}
	.text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.edit.textlink {
		min-height: 44px;
	}
	.card h2 {
		min-height: 44px;
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		margin-top: 1.25rem;
	}
	.ln.big {
		font-size: 1.1rem;
	}
	.ln.over {
		color: var(--warn);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-bottom: 0.5rem;
	}
	.chips .chip {
		min-height: 44px;
	}
	.two {
		display: flex;
		gap: 0.5rem;
	}
	.two label {
		flex: 1;
		min-width: 0;
	}
	.two input,
	.two select {
		width: 100%;
		min-height: 44px;
		box-sizing: border-box;
	}
	.void {
		min-height: 44px;
		margin-left: 0.5rem;
	}
	.card form .btn.big {
		width: 100%;
		margin-top: 0.5rem;
	}
	@media (max-width: 639px) {
		.item .pack .btn {
			width: 100%;
		}
		.batch {
			flex-wrap: wrap;
		}
		.batch .what {
			flex-basis: 100%;
		}
		.tabs {
			justify-content: space-around;
		}
		.badge .wide {
			display: none;
		}
		.foot {
			flex-direction: column-reverse;
			align-items: stretch;
		}
		.foot .btn {
			width: 100%;
		}
		.foot .grow {
			display: none;
		}
	}
</style>
