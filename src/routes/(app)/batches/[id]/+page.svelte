<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { toast } from '../../../../lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const b = $derived(data.batch);
	// svelte-ignore state_referenced_locally
	let reason = $state(form?.reason ?? '');

	// After recording: say so once, then drop ?saved=1 so a reload doesn't repeat it.
	onMount(() => {
		if (!data.saved) return;
		toast.show(
			data.batch.warnings.length
				? { message: data.batch.savedText, details: data.batch.warnings, tone: 'warning' }
				: { message: data.batch.savedText, tone: 'info' }
		);
		const url = new URL(page.url.href);
		url.searchParams.delete('saved');
		goto(url, { state: page.state, shallow: true, replace: true });
	});

	const KIND_TEXT = { kit: 'Prep kits', ingredient: 'Ingredients', packaging: 'Packaging' };
	const groups = $derived(
		(['kit', 'ingredient', 'packaging', 'extra'] as const)
			.map((kind) => ({
				kind,
				heading: kind === 'extra' ? 'Other costs' : KIND_TEXT[kind],
				lines: b.lines.filter((l) => l.kind === kind)
			}))
			.filter((g) => g.lines.length)
	);
</script>

<svelte:head><title>{b.recipeName} batch</title></svelte:head>

<a class="textlink" href="/batches">Back to batches</a>
<h1>{b.recipeName}</h1>
<p class="dim">
	{b.dateText} - {b.batchesText} - {b.statusText}
</p>
<p class="counts">
	<span>{b.madeText}</span>
	<span class="dim">({b.expectedText})</span>
	<span>{b.frozenText}</span>
</p>
{#if b.voidReason}<p class="dim">Reason: {b.voidReason}</p>{/if}

{#if b.warnings.length}
	<section class="warning" aria-label="Warnings">
		<ul>
			{#each b.warnings as w (w)}<li>{w}</li>{/each}
		</ul>
	</section>
{/if}

<section class="sheet" aria-label="Batch contents">
	{#each groups as g (g.kind)}
		<h2>{g.heading}</h2>
		<ul>
			{#each g.lines as l (l.id)}
				<li>
					<span>
						{#if l.prepKitId}
							<a class="textlink" href="/prep/{l.prepKitId}">{l.name}</a>
						{:else}
							{l.amountText ? `${l.amountText} ` : ''}{l.name}
						{/if}
					</span>
					<span class="dim">{l.costText}</span>
				</li>
			{/each}
		</ul>
	{/each}
	<dl class="totals">
		<div>
			<dt>Total cost</dt>
			<dd>{b.costText}</dd>
		</div>
		<div>
			<dt>Cost per item</dt>
			<dd>
				{b.perItemText}
				{#if b.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
			</dd>
		</div>
	</dl>
</section>

{#if b.product}
	<p>
		<a class="textlink" href="/products/{b.product.id}">{b.product.name}</a>
		{#if b.addedText}<span class="dim">- {b.addedText}</span>{/if}
	</p>
{/if}

{#if !b.voided}
	<form
		method="post"
		action="?/void"
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
	>
		<label>
			Reason
			<input name="reason" bind:value={reason} autocomplete="off" />
		</label>
		{#if form?.fields?.reason}<p role="alert">{form.fields.reason}</p>{/if}
		<button type="submit">Void batch</button>
	</form>
{/if}

<style>
	.dim {
		color: var(--text-dim);
	}
	.counts {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.75rem;
		font-weight: 600;
	}
	.badge {
		margin-left: 0.25rem;
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	.sheet {
		max-width: 32rem;
		margin: 1rem 0;
		padding: 0.25rem 0.75rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
	}
	.sheet h2 {
		font-size: 1rem;
		margin: 0.5rem 0 0;
	}
	.sheet ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.sheet li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		padding: 0.25rem 0;
		overflow-wrap: anywhere;
	}
	.totals {
		margin: 0.5rem 0 0;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border);
	}
	.totals div {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}
	.totals dt {
		font-weight: 600;
	}
	.totals dd {
		margin: 0;
	}
	.warning ul {
		margin: 0;
		padding-left: 1.1rem;
	}
	form {
		max-width: 32rem;
		margin: 1rem 0;
	}
</style>
