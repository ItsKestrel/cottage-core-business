<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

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

	let posting = $state<string | null>(null);
	const send =
		(what: string): SubmitFunction =>
		() => {
			posting = what;
			return async ({ update }) => {
				try {
					await update({ reset: false });
				} finally {
					posting = null;
				}
			};
		};
	const notice = $derived(
		form && 'notice' in form
			? form.notice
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

<nav class="tabs" aria-label="Order">
	{#each tabs as t (t.id)}
		<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>{t.label}</a>
	{/each}
</nav>

{#if notice}<p class="warning" role="status">{notice}</p>{/if}

{#if data.tab === 'overview'}
	<div class="overview">
		<div class="col">
			<section class="card" aria-labelledby="items-h">
				<h2 id="items-h">
					Items
					{#if o.status !== 'picked_up' && o.status !== 'cancelled'}
						<a class="edit textlink" href={editHref('items')}>Edit</a>
					{/if}
				</h2>
				{#each o.lines as l (l.id)}
					<div class="ln">
						<span>
							{l.text}{#if l.custom}&nbsp;<span class="dim">custom</span>{/if}
						</span>
						<span>{l.amountText}</span>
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
			<section class="card" aria-labelledby="status-h">
				<h2 id="status-h">Status</h2>
				{#if o.open}
					<form method="post" action="?/status" use:enhance={send('status')}>
						{#each data.statuses as s (s.value)}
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
						{/each}
					</form>
					<p class="dim">Moves on its own when you Make for this order; you can set it any time.</p>
				{:else}
					<p>{o.statusText}</p>
				{/if}
			</section>
		</div>
	</div>

	{#if o.open}
		<div class="foot">
			<form method="post" action="?/cancel" use:enhance={send('cancel')}>
				<button type="submit" class="btn warn" disabled={posting !== null}>Cancel order</button>
			</form>
			<span class="grow"></span>
			<form method="post" action="?/pickup" use:enhance={send('pickup')}>
				<button type="submit" class="btn big" disabled={posting !== null}>Picked up</button>
			</form>
		</div>
	{/if}
{:else}
	<p class="dim coming">Coming next</p>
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
	.foot form {
		margin: 0;
	}
	.coming {
		margin-top: 1rem;
	}
	@media (max-width: 639px) {
		.tabs {
			justify-content: space-around;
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
