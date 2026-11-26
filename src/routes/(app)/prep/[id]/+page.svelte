<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const kit = $derived(data.kit);
	// svelte-ignore state_referenced_locally
	let tossReason = $state(form?.action === 'toss' ? form.reason : '');
	// svelte-ignore state_referenced_locally
	let voidReason = $state(form?.action === 'void' ? form.reason : '');
	// svelte-ignore state_referenced_locally
	let undoReason = $state(form?.action === 'undo' ? form.reason : '');
	const err = (action: 'return' | 'toss' | 'void' | 'undo') =>
		form?.action === action ? form.fields : undefined;
	/** Return and Toss ask once more, so a single mis-tap can't do either. */
	let confirming = $state<'return' | 'toss' | null>(null);
	/** The action whose post is in flight; every button waits so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track =
		(name: string): SubmitFunction =>
		() => {
			pending = name;
			return async ({ update }) => {
				try {
					await update({ reset: false });
				} finally {
					pending = null;
					confirming = null;
				}
			};
		};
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

{#if kit.waiting || kit.undo}
	{#if kit.waiting}
		<div class="acts">
			<a class="btn" href="/batches/new?recipe={kit.recipeId}&kit={kit.id}">Use in a batch</a>
		</div>
	{/if}
	{#if form?.fields?.kit}<p role="alert">{form.fields.kit}</p>{/if}
	{#if form?.fields?.occurredAt}<p role="alert">{form.fields.occurredAt}</p>{/if}

	{#if kit.waiting}
		<form method="post" action="?/return" use:enhance={track('return')}>
			{#if confirming === 'return'}
				<p>Put everything in this kit back in stock?</p>
				<div class="row">
					<button type="submit" disabled={pending !== null}>Confirm return</button>
					<button type="button" class="alt" onclick={() => (confirming = null)}>Cancel</button>
				</div>
			{:else}
				<button type="button" disabled={pending !== null} onclick={() => (confirming = 'return')}>
					Return to stock
				</button>
			{/if}
		</form>

		<form method="post" action="?/toss" use:enhance={track('toss')}>
			<label>
				Reason (optional)
				<input name="reason" bind:value={tossReason} autocomplete="off" />
			</label>
			{#if confirming === 'toss'}
				<p>Throw this kit away? Its cost is written off.</p>
				<div class="row">
					<button type="submit" disabled={pending !== null}>Confirm toss</button>
					<button type="button" class="alt" onclick={() => (confirming = null)}>Cancel</button>
				</div>
			{:else}
				<button type="button" disabled={pending !== null} onclick={() => (confirming = 'toss')}>
					Toss
				</button>
			{/if}
		</form>

		<form method="post" action="?/void" use:enhance={track('void')}>
			<label>
				Reason
				<input name="reason" bind:value={voidReason} autocomplete="off" />
			</label>
			{#if err('void')?.reason}<p role="alert">{err('void')?.reason}</p>{/if}
			<button type="submit" disabled={pending !== null}>Void</button>
		</form>
	{:else if kit.undo}
		<form method="post" action="?/undo" use:enhance={track('undo')}>
			<p class="dim">Tapped by mistake? The kit waits again; the record is kept.</p>
			<label>
				Reason
				<input name="reason" bind:value={undoReason} autocomplete="off" />
			</label>
			{#if err('undo')?.reason}<p role="alert">{err('undo')?.reason}</p>{/if}
			<button type="submit" disabled={pending !== null}>{kit.undo}</button>
		</form>
	{/if}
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
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.alt {
		background: transparent;
		color: var(--accent);
		border: 1px solid var(--accent);
	}
</style>
