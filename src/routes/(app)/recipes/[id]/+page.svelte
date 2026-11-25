<script lang="ts">
	import { enhance } from '$app/forms';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import PhotoField from '../../../../lib/components/PhotoField.svelte';
	import { toast } from '../../../../lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let batches = $state('1');

	// After a save: say so once, then drop ?saved=1 so a reload doesn't repeat it.
	onMount(() => {
		if (!data.saved) return;
		const messages = data.warnings.map((w) => w.message);
		toast.show(
			messages.length
				? { message: 'Recipe saved - check before baking', details: messages, tone: 'warning' }
				: { message: 'Recipe saved', tone: 'info' }
		);
		const url = new URL(page.url.href);
		url.searchParams.delete('saved');
		replaceState(url, page.state);
	});
</script>

<svelte:head><title>{data.recipe.name}</title></svelte:head>

<p><a class="textlink" href="/recipes">Back to Recipes</a></p>
<div class="head">
	<h1>{data.recipe.name}</h1>
	{#if data.recipe.archived}<span class="badge">Archived</span>{/if}
</div>
<p class="dim">Makes {data.recipe.yieldCount}</p>

{#if data.warnings.length}
	<section class="warning before" aria-labelledby="before-h">
		<h2 id="before-h">Before you bake</h2>
		<ul>
			{#each data.warnings as w, i (i)}
				<li>
					{#if w.kind === 'conversion'}
						<a href="/inventory/{w.itemId}">{w.message}</a>
					{:else}
						{w.message}
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<form method="get" action="/bake/{data.recipe.id}" class="bake">
	<label>
		Batches
		<input name="batches" inputmode="decimal" autocomplete="off" bind:value={batches} />
	</label>
	<button type="submit">Bake</button>
</form>

{#snippet itemRows(rows: typeof data.duringBaking)}
	<ul class="rows ing">
		{#each rows as r, i (i)}
			<li>
				<span>
					{r.name}{#if r.archived}
						<span class="dim"> (archived)</span>{/if}
				</span>
				<span class="amount">{r.amountText}</span>
				<span class="money" class:none={r.costText === 'No cost yet'}>{r.costText}</span>
			</li>
		{/each}
	</ul>
{/snippet}

<section aria-labelledby="ingredients-h">
	<h2 id="ingredients-h">Ingredients</h2>
	{#each data.containers as c (c.label)}
		<h3>{c.label}</h3>
		{#if c.lines.length}{@render itemRows(c.lines)}{:else}<p class="dim">Empty</p>{/if}
	{/each}
	{#if data.duringBaking.length}
		<h3>During baking</h3>
		{@render itemRows(data.duringBaking)}
	{/if}
	{#if !data.containers.length && !data.duringBaking.length}<p class="dim">No ingredients.</p>{/if}
</section>

{#if data.packaging.length}
	<section aria-labelledby="packaging-h">
		<h2 id="packaging-h">Packaging</h2>
		<ul class="rows">
			{#each data.packaging as r, i (i)}
				<li>
					<span>
						{r.name}{#if r.archived}
							<span class="dim"> (archived)</span>{/if}
					</span>
					<span class="amount">{r.amountText} {r.perText}</span>
					<span class="money" class:none={r.costText === 'No cost yet'}>{r.costText}</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if data.extras.length}
	<section aria-labelledby="extras-h">
		<h2 id="extras-h">Extras</h2>
		<ul class="rows">
			{#each data.extras as r, i (i)}
				<li>
					<span>{r.description}</span>
					<span class="amount">{r.perText}</span>
					<span class="money">{r.costText}</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section aria-labelledby="cost-h">
	<h2 id="cost-h">Cost</h2>
	<dl class="cost">
		<dt>Batch cost</dt>
		<dd>{data.batchText}</dd>
		<dt>Cost per item</dt>
		<dd>{data.perItemText}</dd>
		{#if data.product}
			<dt>Product</dt>
			<dd>
				<a href="/products/{data.product.id}">{data.product.name}</a>{#if data.product.archived}
					<span class="dim"> (archived)</span>{/if}
			</dd>
			<dt>Price</dt>
			<dd>{data.product.priceText}</dd>
			<dt>Margin</dt>
			<dd>
				{#if data.product.marginText}
					{data.product.marginText}{#if data.product.marginPercentText}
						({data.product.marginPercentText}){/if}
					{#if data.product.lowMargin}<span class="badge">Low margin</span>{/if}
				{:else}
					Cost incomplete
				{/if}
			</dd>
		{/if}
	</dl>
	{#if data.costIncomplete}
		<p class="warning">Cost incomplete - some lines can't be costed yet</p>
	{/if}
</section>

{#if data.recipe.steps.length}
	<section aria-labelledby="method-h">
		<h2 id="method-h">Method</h2>
		<ol>
			{#each data.recipe.steps as s, i (i)}<li>{s}</li>{/each}
		</ol>
	</section>
{/if}

{#if data.recipe.notes}
	<section aria-labelledby="notes-h">
		<h2 id="notes-h">Notes</h2>
		<p class="notes">{data.recipe.notes}</p>
	</section>
{/if}

<PhotoField
	src={data.recipe.hasPhoto ? `/recipes/${data.recipe.id}/photo` : null}
	alt="Photo of {data.recipe.name}"
	error={form && 'photoError' in form ? form.photoError : null}
/>

<div class="actions">
	<a class="btn" href="/recipes/{data.recipe.id}/edit">Edit</a>
	{#if data.recipe.archived}
		<form method="post" action="?/restore" use:enhance>
			<button type="submit" class="alt">Restore</button>
		</form>
	{:else}
		<form method="post" action="?/archive" use:enhance>
			<button type="submit" class="alt">Archive</button>
		</form>
	{/if}
</div>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
	}
	h1 {
		margin-bottom: 0.25rem;
		overflow-wrap: anywhere;
		font-family: var(--font-recipe);
	}
	h2 {
		font-size: 1.15rem;
		margin: 1.25rem 0 0.5rem;
	}
	h3 {
		font-size: 1rem;
		margin: 0.75rem 0 0.25rem;
	}
	.dim {
		color: var(--text-dim);
	}
	.before {
		margin: 1rem 0;
	}
	.before h2 {
		margin-top: 0;
	}
	.before ul {
		margin: 0;
		padding-left: 1.25rem;
	}
	.before a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.bake {
		display: flex;
		align-items: end;
		gap: 0.5rem;
		max-width: 20rem;
	}
	.bake label {
		flex: 1;
		margin-bottom: 0;
	}
	.bake input {
		width: 100%;
	}
	/* The recipe's own serif: ingredient rows only. */
	.ing {
		font-family: var(--font-recipe);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		max-width: 40rem;
	}
	.rows li {
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: 0.25rem 1rem;
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--border);
		overflow-wrap: anywhere;
	}
	.money {
		font-family: system-ui, sans-serif;
	}
	.money,
	.cost dd {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.money.none {
		color: var(--warn);
	}
	.cost {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 1rem;
		max-width: 24rem;
		margin: 0 0 0.75rem;
	}
	.cost dt,
	.cost dd {
		margin: 0;
	}
	.notes {
		white-space: pre-wrap;
	}
	.badge {
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1.5rem;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
		font-weight: 600;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	@media (max-width: 30rem) {
		.rows li {
			grid-template-columns: 1fr auto;
		}
		.rows .amount {
			grid-column: 1;
			color: var(--text-dim);
		}
	}
</style>
