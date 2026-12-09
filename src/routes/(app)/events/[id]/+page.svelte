<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import { page } from '$app/state';
	import { withBack } from '../../../../lib/back-link';
	import { onMount } from 'svelte';
	import EventSheet from '../EventSheet.svelte';
	import PlanTab from './PlanTab.svelte';
	import SuppliesCard from './SuppliesCard.svelte';
	import TillCard from '../../../../lib/components/TillCard.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const h = $derived(data.header);
	const tabs = [
		{ id: 'overview', label: 'Overview' },
		{ id: 'plan', label: 'Plan' }
	] as const;
	// A back param given to the page stays on its tab links.
	const tabHref = (t: string) => {
		const base = t === 'overview' ? `/events/${data.id}` : `/events/${data.id}?tab=${t}`;
		return h.backHref === '/calendar' ? base : withBack(base, h.backHref);
	};
	const planHref = $derived(tabHref('plan'));
	// An action URL that keeps the page's own params (tab, back), so a no-JS post stays put.
	const ownParams = $derived(
		[...page.url.searchParams]
			.filter(([k]) => !k.startsWith('/'))
			.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
	);
	const act = (name: string) => `?${[...ownParams, `/${name}`].join('&')}`;
	const boothError = $derived(form && 'boothFeeError' in form ? form.boothFeeError : null);
	const planError = $derived(
		form && 'planError' in form && form.planError
			? { message: form.planError, product: form.product }
			: null
	);

	let pending = $state<string | null>(null);
	const track = (name: string) => () => {
		pending = name;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			try {
				await update({ reset: false });
			} finally {
				pending = null;
			}
		};
	};
	// On a phone Edit opens as a sheet; the link still works without the script and on wider screens.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	let editing = $state(false);
	function openEdit(e: MouseEvent) {
		if (!hydrated || !window.matchMedia('(max-width: 639.98px)').matches) return;
		e.preventDefault();
		editing = true;
	}
	const showCards = $derived(data.phase !== 'after');
</script>

<svelte:head><title>{h.name}</title></svelte:head>

<div class="top" data-hydrated={hydrated ? 'true' : undefined}>
	<a class="textlink" href={h.backHref}>&larr; {h.backLabel}</a>
	<span class="grow"></span>
	<a class="btn alt" href={h.editHref} onclick={openEdit}>Edit</a>
	<details class="more">
		<summary class="btn alt" aria-label="More actions">⋯</summary>
		<div class="menu">
			<form method="post" action="?/archive" use:enhance={track('archive')}>
				<button type="submit" class="item" disabled={pending === 'archive'}>Archive event</button>
			</form>
		</div>
	</details>
</div>
<EventSheet
	title="Edit event"
	open={editing}
	onclose={() => (editing = false)}
	action={h.editHref}
	values={data.editValues}
	submitLabel="Save"
	stay
/>
<h1>{h.name}</h1>
<p class="dim sub">{h.subText}</p>

<nav class="tabs" aria-label="Event">
	{#each tabs as t (t.id)}
		<a href={tabHref(t.id)} aria-current={data.tab === t.id ? 'page' : undefined}>{t.label}</a>
	{/each}
</nav>

{#if boothError}<p role="alert">{boothError}</p>{/if}

{#snippet recordButton()}
	<form method="post" action={act('boothFee')} use:enhance={track('boothFee')}>
		<button
			type="submit"
			class="btn alt"
			aria-label="Record booth fee"
			disabled={pending === 'boothFee'}
		>
			Record
		</button>
	</form>
{/snippet}

{#if data.tab === 'plan'}
	<PlanTab plan={data.plan} addable={data.addable} error={planError}>
		<SuppliesCard
			supplies={data.supplies}
			choices={data.supplyChoices}
			due={data.suppliesDue}
			{form}
			{act}
		/>
	</PlanTab>
{:else}
	<div class="overview">
		{#if data.checkoutHref}
			<a class="btn checkout" href={data.checkoutHref}>Open Checkout</a>
		{/if}

		{#if showCards}
			{#if data.planCard}
				{@const p = data.planCard}
				<section class="card plan" aria-labelledby="plan-h">
					<h2 id="plan-h">Plan <a class="link" href={planHref}>Open &rarr;</a></h2>
					<div class="ln">
						<span>Menu</span>
						<span>
							{p.productCount}
							{p.productCount === 1 ? 'product' : 'products'} · {p.itemCount}
							{p.itemCount === 1 ? 'item' : 'items'}
						</span>
					</div>
					<div class="ln"><span>Ready</span><span>{p.readyCount} of {p.productCount}</span></div>
					{#if p.toMakeCount > 0}
						<div class="ln warn">
							<span>Still to make</span>
							<span>{p.toMakeCount} {p.toMakeCount === 1 ? 'product' : 'products'}</span>
						</div>
					{/if}
				</section>
			{:else}
				<section class="card plan" aria-labelledby="plan-h">
					<h2 id="plan-h">Plan the menu</h2>
					<p class="dim">Choose what to bring and see what to make.</p>
					<a class="btn alt" href={planHref}>Plan the menu</a>
				</section>
			{/if}

			{#if data.boothFee}
				<section class="card" aria-labelledby="fee-h">
					<h2 id="fee-h">Booth fee</h2>
					<div class="ln">
						{#if data.boothFee.recorded && data.boothFee.href}
							<span>{data.boothFee.text}</span>
							<a class="textlink" href={data.boothFee.href} aria-label="Booth fee recorded">
								✓ recorded
							</a>
						{:else}
							<span>{data.boothFee.text} <span class="dim">not recorded</span></span>
							{@render recordButton()}
						{/if}
					</div>
				</section>
			{/if}

			{#if data.lastTime}
				{@const l = data.lastTime}
				<section class="card" aria-labelledby="last-h">
					<h2 id="last-h">Last time <a class="link" href={l.href}>{l.dateText} &rarr;</a></h2>
					<div class="ln"><span>Sales</span><span>{l.salesText}</span></div>
					<div class="ln"><span>Event profit</span><span>{l.profitText}</span></div>
					{#if l.bestSeller}
						<div class="ln"><span class="dim">Best seller</span><span>{l.bestSeller}</span></div>
					{/if}
				</section>
			{/if}
		{/if}

		{#if data.tiles}
			{@const t = data.tiles}
			{@const w = data.howItWent}
			<div class="tiles">
				<div class="tile">
					<div class="l">Sales</div>
					<div class="v">{t.salesText}</div>
					{#if t.changeText}<div class="s">{t.changeText}</div>{/if}
				</div>
				<div class="tile">
					<div class="l">Gross profit</div>
					<div class="v">{t.grossText}</div>
					<div class="s">{t.grossPctText}</div>
				</div>
				<div class="tile">
					<div class="l">Event profit</div>
					<div class="v">{t.profitText}</div>
					<div class="s">after booth fee</div>
				</div>
			</div>

			<section class="card" aria-labelledby="went-h">
				<h2 id="went-h">
					How it went <a class="link" href={w.salesHref}>{w.saleCountText} &rarr;</a>
				</h2>
				<div class="ln"><span>Sales</span><span>{w.salesText}</span></div>
				{#if w.discountText}
					<div class="ln dim"><span>Discounts</span><span>{w.discountText}</span></div>
				{/if}
				<div class="ln"><span>Cost of goods sold</span><span>−{w.cogsText}</span></div>
				<div class="ln">
					<span>Giveaways and tossed, at cost</span><span>−{w.writeOffText}</span>
				</div>
				{#if w.suppliesText}
					<div class="ln"><span>Supplies used</span><span>−{w.suppliesText}</span></div>
				{/if}
				<div class="ln">
					<span>
						Booth fee
						{#if w.boothFee.recorded && w.boothFee.href}
							<a class="textlink" href={w.boothFee.href} aria-label="Booth fee recorded">
								✓ recorded
							</a>
						{:else if w.boothFee.text}
							<span class="dim">not recorded</span>
						{/if}
					</span>
					{#if w.boothFee.recorded}
						<span>−{w.boothFee.text}</span>
					{:else if w.boothFee.text && !showCards}
						<div class="fee"><span>{w.boothFee.text}</span>{@render recordButton()}</div>
					{:else}
						<span>{w.boothFee.text ?? 'None'}</span>
					{/if}
				</div>
				<div class="ln"><span>Other expenses</span><span>{w.otherText}</span></div>
				<div class="ln total"><span>Event profit</span><span>{w.profitText}</span></div>
				<p class="dim note">
					Event profit is not cash Net. Tax collected: {w.taxText}{#if w.costsMissing}
						(some costs missing){/if}
				</p>
			</section>
		{/if}

		{#if data.till}
			<TillCard
				till={data.till}
				action={act('till')}
				error={form && 'tillError' in form ? (form.tillError ?? null) : null}
				saved={!!form && 'tillSaved' in form}
				{enhance}
			/>
		{/if}

		<section class="card" aria-labelledby="details-h">
			<h2 id="details-h">Details</h2>
			<div class="ln"><span class="dim">Tax rate</span><span>{data.details.taxText}</span></div>
			<div class="ln">
				<span class="dim">Booth fee</span><span>{data.details.boothFeeText ?? 'None'}</span>
			</div>
			{#if data.details.notes}
				<div class="notes"><span class="dim">Notes</span><br />{data.details.notes}</div>
			{/if}
		</section>
	</div>
{/if}

<style>
	.top {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.grow {
		flex: 1;
	}
	h1 {
		margin: 0.25rem 0 0;
		font-size: 1.4rem;
		overflow-wrap: anywhere;
	}
	.sub {
		margin: 0.15rem 0 0;
	}
	.more {
		position: relative;
	}
	.more summary {
		list-style: none;
		min-width: 44px;
	}
	.more summary::-webkit-details-marker {
		display: none;
	}
	.more .menu {
		position: absolute;
		right: 0;
		top: calc(100% + 0.25rem);
		z-index: 10;
		min-width: 12rem;
		padding: 0.25rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
	}
	.more form {
		margin: 0;
	}
	.more .item {
		width: 100%;
		text-align: left;
		background: transparent;
		color: var(--danger);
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
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
		gap: 0.75rem;
		align-items: start;
	}
	.checkout,
	.tiles {
		grid-column: 1 / -1;
	}
	.checkout {
		width: 100%;
		min-height: 52px;
		font-size: 1.05rem;
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
	}
	.card.plan {
		background: var(--surface-alt);
	}
	.card h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.25rem;
		font-size: 1rem;
	}
	.card h2 .link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-left: auto;
		font-weight: 400;
		font-size: 0.9rem;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		font-variant-numeric: tabular-nums;
	}
	.ln > span:last-child {
		text-align: right;
	}
	.ln.warn {
		color: var(--warn);
		font-weight: 700;
	}
	.ln.total {
		font-weight: 700;
		font-size: 1.05rem;
		border-bottom: 0;
	}
	.ln form {
		margin: 0;
	}
	.fee {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.note,
	.notes {
		margin: 0.4rem 0 0;
		overflow-wrap: anywhere;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
		gap: 0.6rem;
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
	@media (max-width: 639px) {
		.tabs {
			justify-content: space-around;
		}
	}
</style>
