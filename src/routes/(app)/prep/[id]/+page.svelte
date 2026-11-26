<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const kit = $derived(data.kit);
	// svelte-ignore state_referenced_locally
	let tossReason = $state(form?.action === 'toss' ? form.reason : '');
	// svelte-ignore state_referenced_locally
	let voidReason = $state(form?.action === 'void' ? form.reason : '');
	const err = (action: 'return' | 'toss' | 'void') =>
		form?.action === action ? form.fields : undefined;
</script>

<svelte:head><title>{kit.recipeName} prep</title></svelte:head>

<a class="textlink" href="/prep">Back to prep</a>
<h1>{kit.recipeName}</h1>
<p class="dim">
	{kit.batchesText} - prepped {kit.dateText} - {kit.statusText} - {kit.costText}
	{#if kit.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
</p>
{#if kit.voidReason}<p class="dim">Reason: {kit.voidReason}</p>{/if}

{#if kit.warnings.length}
	<section class="warning" aria-label="Warnings">
		<ul>
			{#each kit.warnings as w, i (i)}<li>{w}</li>{/each}
		</ul>
	</section>
{/if}

<section class="sheet" aria-label="Kit contents">
	{#each kit.containers as c (c.heading)}
		<h2>{c.heading}</h2>
		<ul>
			{#each c.lines as l (l.id)}
				<li><span>{l.text}</span> <span class="dim">{l.costText}</span></li>
			{/each}
		</ul>
	{/each}
</section>

{#if kit.waiting}
	<div class="acts">
		<a class="btn" href="/batches/new?recipe={kit.recipeId}&kit={kit.id}">Use in a batch</a>
	</div>
	{#if form?.fields?.kit}<p role="alert">{form.fields.kit}</p>{/if}
	{#if form?.fields?.occurredAt}<p role="alert">{form.fields.occurredAt}</p>{/if}

	<form
		method="post"
		action="?/return"
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
	>
		<button type="submit">Return to stock</button>
	</form>

	<form
		method="post"
		action="?/toss"
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
	>
		<label>
			Reason (optional)
			<input name="reason" bind:value={tossReason} autocomplete="off" />
		</label>
		<button type="submit">Toss</button>
	</form>

	<form
		method="post"
		action="?/void"
		use:enhance={() =>
			async ({ update }) =>
				update({ reset: false })}
	>
		<label>
			Reason
			<input name="reason" bind:value={voidReason} autocomplete="off" />
		</label>
		{#if err('void')?.reason}<p role="alert">{err('void')?.reason}</p>{/if}
		<button type="submit">Void</button>
	</form>
{/if}

<style>
	.dim {
		color: var(--text-dim);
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
		gap: 1rem;
		padding: 0.25rem 0;
	}
	.warning ul {
		margin: 0;
		padding-left: 1.1rem;
	}
	.acts {
		margin: 1rem 0;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border-radius: 6px;
		background: var(--accent);
		color: var(--accent-text);
		text-decoration: none;
		font-weight: 600;
	}
	form {
		max-width: 32rem;
		margin: 1rem 0;
	}
</style>
