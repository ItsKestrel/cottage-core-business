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
	const k = $derived(data.kitchen);
	// The batches boxes, refilled from the page data after each save.
	let typedBatches = $state<Record<string, string>>({});
	$effect.pre(() => {
		typedBatches = Object.fromEntries(k.recipes.map((r) => [r.recipeId, r.batches]));
	});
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
				<p class="dim">Nothing on this order is made from a recipe</p>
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
