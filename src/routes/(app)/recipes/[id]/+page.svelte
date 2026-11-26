<script lang="ts">
	import '../../../../lib/recipe-card.css';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import PhotoField from '../../../../lib/components/PhotoField.svelte';
	import RecipeSidePanel from '../../../../lib/components/RecipeSidePanel.svelte';
	import ViewSwitch from '../../../../lib/components/ViewSwitch.svelte';
	import { toast } from '../../../../lib/toast.svelte';
	import { readViewPref, writeViewPref, type ViewPref } from '../../../../lib/view-pref';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let batches = $state('1');
	// The server always draws List; a remembered Grouped is applied once the page is live.
	let view = $state<ViewPref>('list');
	let hydrated = $state(false);

	onMount(() => {
		view = readViewPref();
		hydrated = true;
	});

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
		goto(url, { state: page.state, shallow: true, replace: true });
	});

	const NO_COST = 'No cost yet';
	const fill = (n: number) => `var(--badge-${((n - 1) % 8) + 1})`;
	/** "1 1/2 cup" as amount and unit: quantities never contain a space, unit labels may. */
	function splitAmount(text: string): [string, string] {
		const at = text.indexOf(' ');
		return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
	}

	const margin = $derived(
		data.product
			? {
					text: data.product.marginText ?? '-',
					percent: data.product.marginPercentText,
					low: data.product.lowMargin
				}
			: null
	);
	const warnings = $derived(
		data.warnings.map((w) => ({
			message: w.message,
			href: w.kind === 'conversion' ? `/inventory/${w.itemId}` : undefined
		}))
	);
</script>

<svelte:head><title>{data.recipe.name}</title></svelte:head>

{#snippet numberBadge(n: number)}
	<span class="rc-badge" style:--fill={fill(n)} aria-hidden="true">{n}</span>
{/snippet}
{#snippet ovenBadge()}
	<span class="rc-badge dashed oven" aria-hidden="true">&#9832;</span>
{/snippet}

{#snippet itemName(r: { name: string; archived: boolean; warnings: string[] })}
	<span class="name">
		{r.name}{#if r.archived}<span class="rc-tag">(archived)</span>{/if}
		{#each r.warnings as w, i (i)}<span class="rc-tag">{w}</span>{/each}
	</span>
{/snippet}

{#snippet amountCells(amountText: string)}
	{@const [qty, unit] = splitAmount(amountText)}
	<span class="amt">{qty}</span>{' '}<span class="unit">{unit}</span>
{/snippet}

{#snippet costCell(costText: string)}
	<span class="cost" class:none={costText === NO_COST}>{costText}</span>
{/snippet}

{#snippet groupRows(rows: typeof data.duringBaking)}
	{#if rows.length}
		<ul class="rc-rows no-ctr">
			{#each rows as r, i (i)}
				<li class="rc-row">
					{@render amountCells(r.amountText)}
					{@render itemName(r)}
					{@render costCell(r.costText)}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="rc-empty">Empty</p>
	{/if}
{/snippet}

<p><a class="textlink" href="/recipes">Back to Recipes</a></p>

<div class="recipe-page" data-hydrated={hydrated ? 'true' : undefined}>
	<div class="recipe-card">
		<div class="rc-head">
			<div>
				<div class="rc-title">
					<h1>{data.recipe.name}</h1>
					{#if data.recipe.archived}<span class="rc-tag">Archived</span>{/if}
				</div>
				<p class="rc-meta">
					Makes {data.recipe.yieldCount}{#if data.product}{' · Product: '}<a
							href="/products/{data.product.id}"
						>
							{data.product.name}
						</a>{#if data.product.archived}<span class="rc-tag">
								(archived)
							</span>{/if}{` (${data.product.priceText})`}{/if}
				</p>
			</div>
			<ViewSwitch bind:view onchange={writeViewPref} />
		</div>

		<section aria-labelledby="ingredients-h">
			<h2 class="rc-section-h" id="ingredients-h"><span>Ingredients</span></h2>
			{#if !data.ingredients.length && !data.containers.length}
				<p class="rc-empty">No ingredients.</p>
			{:else if view === 'list'}
				{#if data.containers.length}
					<p class="rc-ctrs">
						Containers:
						{#each data.containers as c (c.label)}
							<span>{@render numberBadge(c.number)} {c.name}</span>
						{/each}
					</p>
				{/if}
				{#if !data.ingredients.length}<p class="rc-empty">No ingredients.</p>{:else}
					<ul class="rc-rows" aria-labelledby="ingredients-h">
						{#each data.ingredients as r, i (i)}
							<li class="rc-row">
								{@render amountCells(r.amountText)}
								{@render itemName(r)}
								<span class="ctr">
									{#if r.containerNumber !== null}
										{@render numberBadge(r.containerNumber)}
										<span class="sr-only">{r.containerNumber}: {r.containerName}</span>
									{:else}
										{@render ovenBadge()}
										<span class="sr-only">During baking</span>
									{/if}
								</span>
								{@render costCell(r.costText)}
							</li>
						{/each}
					</ul>
				{/if}
			{:else}
				{#each data.containers as c (c.label)}
					<h3 class="rc-section-h">
						<span>
							{@render numberBadge(c.number)}<span class="sr-only">{c.number}: </span>{c.name}
						</span>
					</h3>
					{@render groupRows(c.lines)}
				{/each}
				{#if data.duringBaking.length}
					<h3 class="rc-section-h"><span>{@render ovenBadge()}During baking</span></h3>
					{@render groupRows(data.duringBaking)}
				{/if}
			{/if}
		</section>

		{#if data.packaging.length}
			<section aria-labelledby="packaging-h">
				<h2 class="rc-section-h" id="packaging-h"><span>Packaging</span></h2>
				<ul class="rc-rows no-ctr">
					{#each data.packaging as r, i (i)}
						<li class="rc-row">
							{@render amountCells(r.amountText)}
							<span class="name">
								{r.name}{#if r.archived}<span class="rc-tag">(archived)</span>{/if}
								<small>{r.perText}</small>
								{#each r.warnings as w, i (i)}<span class="rc-tag">{w}</span>{/each}
							</span>
							{@render costCell(r.costText)}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.extras.length}
			<section aria-labelledby="extras-h">
				<h2 class="rc-section-h" id="extras-h"><span>Extras</span></h2>
				<ul class="rc-rows no-ctr">
					{#each data.extras as r, i (i)}
						<li class="rc-row">
							<span class="amt"></span><span class="unit"></span>
							<span class="name">{r.description} <small>{r.perText}</small></span>
							{@render costCell(r.costText)}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.recipe.steps.length}
			<section aria-labelledby="method-h">
				<h2 class="rc-section-h" id="method-h"><span>Method</span></h2>
				<ol class="rc-steps">
					{#each data.recipe.steps as s, i (i)}<li>{s}</li>{/each}
				</ol>
			</section>
		{/if}

		{#if data.recipe.notes}
			<section aria-labelledby="notes-h">
				<h2 class="rc-section-h" id="notes-h"><span>Notes</span></h2>
				<p class="rc-notes">{data.recipe.notes}</p>
			</section>
		{/if}
	</div>

	<RecipeSidePanel
		batch={data.batchText}
		perItem={data.perItemText}
		{margin}
		costIncomplete={data.costIncompleteText}
		{warnings}
	>
		<form method="get" action="/bake/{data.recipe.id}" class="bake">
			<label>
				Batches
				<input name="batches" inputmode="decimal" autocomplete="off" bind:value={batches} />
			</label>
			<button type="submit">Bake</button>
		</form>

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

		<div class="photo">
			<PhotoField
				src={data.recipe.hasPhoto ? `/recipes/${data.recipe.id}/photo` : null}
				alt="Photo of {data.recipe.name}"
				error={form && 'photoError' in form ? form.photoError : null}
			/>
		</div>
	</RecipeSidePanel>
</div>

<style>
	.bake {
		display: flex;
		align-items: end;
		gap: 0.5rem;
	}
	.bake label {
		flex: 1;
		min-width: 0;
		margin-bottom: 0;
	}
	.bake input {
		width: 100%;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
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
	.photo {
		margin-top: 0.75rem;
	}
	.photo :global(h2) {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}
	.photo :global(input[type='file']) {
		width: 100%;
		max-width: 100%;
	}
</style>
