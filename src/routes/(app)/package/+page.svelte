<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Sheet from '../../../lib/components/Sheet.svelte';
	import PackForm from './PackForm.svelte';
	import type { PageProps } from './$types';
	import type { ActionDataOf } from '../../../lib/backend/types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	let query = $state('');
	const shown = $derived(
		data.goods.filter((g) => g.name.toLowerCase().includes(query.trim().toLowerCase()))
	);

	// A tablet shows the pack pane beside the list (laid out by CSS, so the server's HTML is already
	// right); a phone opens it as a sheet once a good is picked, which only exists after mount.
	let wide = $state(false);
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
		const mq = matchMedia('(min-width: 900px)');
		wide = mq.matches;
		const change = (e: MediaQueryListEvent) => (wide = e.matches);
		mq.addEventListener('change', change);
		return () => mq.removeEventListener('change', change);
	});
	const itemInUrl = $derived(page.url.searchParams.has('item'));

	const picked = $derived(data.picked);
	/** Carries the pack count and where we came from through a tap on the page. */
	function keep(q: URLSearchParams) {
		const packs = page.url.searchParams.get('packs');
		if (packs) q.set('packs', packs);
		if (data.back) q.set('back', data.back.href);
	}
	const goodHref = (itemId: string) => {
		const q = new URLSearchParams({ item: itemId });
		keep(q);
		return `/package?${q}`;
	};
	/** The chip for the product already open keeps its order, so tapping it again stays "For #N". */
	function chipHref(productId: string) {
		const q = new URLSearchParams({ item: picked!.itemId, product: productId });
		keep(q);
		const o = data.product?.id === productId ? packForm?.forOrder : null;
		if (o) {
			q.set('order', o.orderId);
			q.set('line', o.lineId);
		}
		return `/package?${q}`;
	}
	const packForm = $derived(data.form);
	const errorField = $derived(form && 'field' in form ? form.field : null);
	// A fresh form whenever the product, or what's on hand for it, changes.
	const formKey = $derived(
		`${data.product?.id}|${packForm?.takes.map((t) => t.beforeBase).join(',')}|${packForm?.forOrder?.lineId}`
	);
</script>

<svelte:head><title>Package</title></svelte:head>

{#snippet pane()}
	{#if data.packed}
		<div class="status" role="status">
			<span class="message">{data.packed.message}</span>
			{#if data.packed.warnings.length}
				<ul>
					{#each data.packed.warnings as w (w)}<li>{w}</li>{/each}
				</ul>
			{/if}
		</div>
	{/if}
	{#if picked}
		<h2 class="title">
			{picked.name} <span class="amt">{picked.amountText}</span>
		</h2>
		<p class="amt narrow-only">{picked.amountText}</p>
		{#if picked.products.length === 0}
			<p class="empty">
				No product uses {picked.name} yet.
				<a class="textlink" href="/products/new">New product</a>
			</p>
		{:else}
			<ul class="chips">
				{#each picked.products as p (p.productId)}
					<li>
						<a
							class="chip"
							class:on={data.product?.id === p.productId}
							class:none={p.upTo === 0}
							href={chipHref(p.productId)}
						>
							{p.name} · up to {p.upTo}
						</a>
					</li>
				{/each}
			</ul>
		{/if}
		{#if data.product && packForm}
			{#key formKey}
				<PackForm
					product={data.product}
					itemId={picked.itemId}
					form={packForm}
					message={form?.message ?? null}
					{errorField}
					back={data.back?.href ?? null}
				/>
			{/key}
		{/if}
	{:else}
		<p class="empty">Pick a good</p>
	{/if}
{/snippet}

<div class="package">
	<div class="left">
		{#if data.back}
			<a class="back" href={data.back.href}>
				<span aria-hidden="true">&larr;&nbsp;</span>{data.back.label}
			</a>
		{/if}
		<div class="head">
			<h1>Package</h1>
			<input
				class="search"
				type="search"
				aria-label="Search goods"
				placeholder="Search goods"
				autocomplete="off"
				bind:value={query}
			/>
		</div>

		<section aria-labelledby="ready-h">
			<p class="meta" id="ready-h">Unpackaged goods on hand</p>
			{#if data.goods.length === 0}
				<p class="empty">
					Nothing to package right now. <a class="textlink" href="/make">Make something</a>
				</p>
			{:else if shown.length === 0}
				<p class="empty">No goods match</p>
			{:else}
				<ul class="rows">
					{#each shown as g (g.itemId)}
						{@const isPicked = picked?.itemId === g.itemId}
						{@const on = isPicked && (wide || itemInUrl)}
						<li>
							<a
								class="row"
								class:on={isPicked && itemInUrl}
								class:auto={isPicked && !itemInUrl}
								class:off={!g.onHand || g.productCount === 0}
								href={goodHref(g.itemId)}
								aria-current={on ? 'true' : undefined}
							>
								<div>
									<b>{g.amountText}</b>
									{g.name}
									{#if g.detailText}<small>{g.detailText}</small>{/if}
								</div>
								<span class="count">
									{g.productCount}
									{g.productCount === 1 ? 'product' : 'products'}
								</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	</div>

	{#if !mounted || wide}
		<div class="right" class:inurl={itemInUrl}>{@render pane()}</div>
	{:else if picked}
		<Sheet title={picked.name} open={itemInUrl} autofocus={false} onclose={() => goto('/package')}>
			<a class="close" href="/package">Close</a>
			{@render pane()}
		</Sheet>
	{/if}
</div>

<style>
	.package {
		overflow-wrap: anywhere;
	}
	.left {
		max-width: 40rem;
	}
	/* Before the page is live a phone shows the pane under the list, only once a good is picked. */
	.right {
		display: none;
		max-width: 36rem;
	}
	.right.inurl {
		display: block;
	}
	.title {
		display: none;
	}
	@media (min-width: 900px) {
		.package {
			display: grid;
			grid-template-columns: minmax(16rem, 22rem) minmax(0, 1fr);
			gap: 1.5rem;
			align-items: start;
		}
		.left {
			max-width: none;
		}
		.right {
			display: block;
		}
		.title {
			display: block;
		}
		.narrow-only {
			display: none;
		}
		.row.auto {
			border-color: var(--accent);
			background: var(--accent-soft, var(--bg));
			box-shadow: inset 3px 0 0 var(--accent);
		}
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--accent);
		text-decoration: none;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	h1 {
		font-family: var(--font-recipe);
		margin: 0.1rem 0;
	}
	.search {
		flex: 1;
		min-width: 8rem;
		max-width: 14rem;
		min-height: 40px;
		box-sizing: border-box;
		padding: 0.4rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		font: inherit;
	}
	.meta {
		margin: 0 0 0.75rem;
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	.title {
		margin: 0.1rem 0 0.5rem;
		font-family: var(--font-recipe);
		font-size: 1.3rem;
	}
	.amt {
		color: var(--text-dim);
		font-size: 0.9rem;
		font-weight: 400;
		margin: 0 0 0.5rem;
	}
	.title .amt {
		margin: 0;
	}
	.rows,
	.chips {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rows {
		display: grid;
		gap: 0.4rem;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		min-height: 44px;
		box-sizing: border-box;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
		text-decoration: none;
	}
	a.row:hover {
		border-color: var(--accent);
	}
	.row.on {
		border-color: var(--accent);
		background: var(--accent-soft, var(--bg));
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.row.off {
		color: var(--text-dim);
	}
	.row b {
		font-size: 1.05rem;
	}
	.row small {
		display: block;
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.count {
		flex: none;
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0 0 0.75rem;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		box-sizing: border-box;
		padding: 0.2rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		color: var(--text);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.chip.on {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
	}
	.chip.none:not(.on) {
		color: var(--text-dim);
	}
	.status {
		margin: 0 0 0.75rem;
		padding: 0.5rem 0.7rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		font-weight: 600;
	}
	.status ul {
		margin: 0.3rem 0 0;
		padding-left: 1.2rem;
		color: var(--warn);
		font-weight: 400;
		font-size: 0.9rem;
	}
	.close {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--accent);
		text-decoration: none;
	}
	.empty {
		color: var(--text-dim);
	}
	@media (pointer: coarse) {
		.search {
			min-height: 44px;
		}
		.chip {
			min-height: 44px;
		}
	}
</style>
