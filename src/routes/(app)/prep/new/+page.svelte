<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// What was typed survives a failed save (form) and a reload (the URL).
	// svelte-ignore state_referenced_locally
	const start = form?.values ?? data.values;
	let recipe = $state(start.recipe);
	let batches = $state(start.batches);
	let combined = $state(start.combined);
	let date = $state(start.date);

	const fields = $derived(form?.fields ?? data.fields);
	// Picking before the page is live would not redraw the sheet; tests wait for this.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	let suppress = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function query() {
		const q = new URLSearchParams();
		if (recipe) q.set('recipe', recipe);
		if (batches) q.set('batches', batches);
		if (combined) q.set('combined', '1');
		if (date) q.set('date', date);
		return q.toString();
	}

	function cancelPending() {
		clearTimeout(timer);
		suppress = true;
	}

	// After a failed save, make the URL (and so the sheet) match the posted fields.
	onMount(() => {
		if (!form?.values) return;
		const q = query();
		if (q !== page.url.searchParams.toString()) goto(`?${q}`, { replace: true, reset: false });
	});

	/** Redraws the sheet from the URL without moving focus or losing what is typed. */
	function refresh() {
		clearTimeout(timer);
		if (suppress) return;
		const q = query();
		if (q === page.url.searchParams.toString()) return;
		goto(`?${q}`, { replace: true, reset: false });
	}
	// Typing waits for a pause; picking from a list or a box updates at once.
	function typing() {
		clearTimeout(timer);
		timer = setTimeout(refresh, 600);
	}
	// A post in flight disables Mark prepped, so a double tap prepares once.
	let submitting = $state(false);
	let sent = false;
	function onsubmit(e: SubmitEvent) {
		if ((e.submitter as HTMLButtonElement | null)?.formMethod !== 'post') return;
		if (sent) {
			e.preventDefault();
			return;
		}
		sent = true;
		// After the submit event, so the browser still sends the form.
		setTimeout(() => (submitting = true), 0);
	}
	onMount(() => {
		// Back to a page kept in memory: it can be posted again.
		const reset = (e: PageTransitionEvent) => {
			if (e.persisted) sent = submitting = false;
		};
		window.addEventListener('pageshow', reset);
		return () => window.removeEventListener('pageshow', reset);
	});

	function onkeydown(e: KeyboardEvent) {
		// Enter in a field redraws the sheet; it never marks anything prepped.
		if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
			e.preventDefault();
			refresh();
		}
	}
</script>

<svelte:head><title>New prep</title></svelte:head>

<h1>New prep</h1>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
	id="prepform"
	data-hydrated={hydrated}
	method="get"
	action="/prep/new"
	onchange={refresh}
	{onkeydown}
	{onsubmit}
>
	<!-- First submit button: Enter before the page is live (or without scripts) redraws the sheet. -->
	<button type="submit" class="show" class:live={hydrated}>Show prep sheet</button>
	<label>
		Recipe
		<select name="recipe" bind:value={recipe}>
			<option value="">Choose a recipe</option>
			{#each data.recipes as r (r.id)}
				<option value={r.id} disabled={!r.canPrep}>
					{r.name}{r.canPrep ? '' : ' (no prep containers)'}
				</option>
			{/each}
		</select>
	</label>
	{#if fields.recipe}<p role="alert">{fields.recipe}</p>{/if}

	<label>
		Batches
		<input
			name="batches"
			inputmode="numeric"
			autocomplete="off"
			bind:value={batches}
			oninput={typing}
		/>
	</label>
	{#if fields.batches}<p role="alert">{fields.batches}</p>{/if}

	<label class="check">
		<input type="checkbox" name="combined" bind:checked={combined} />
		Combine batches into one set
	</label>

	<label>
		Date
		<input name="date" type="date" bind:value={date} oninput={typing} />
	</label>
	{#if fields.occurredAt}<p role="alert">{fields.occurredAt}</p>{/if}
</form>

{#if data.sheet}
	<section class="sheet" aria-label="Prep sheet">
		<h2 class="recipe">{data.sheet.recipeName}</h2>
		{#each data.sheet.sets as set (set.label)}
			<section class="set">
				<h2>{set.label}</h2>
				{#each set.containers as c (c.number)}
					<h3>{c.number}: {c.name}</h3>
					<ul>
						{#each c.lines as l, i (i)}
							<li>
								<label class="check">
									<input type="checkbox" />
									{l.amountText}
									{l.unitLabel}
									{l.itemName}
								</label>
							</li>
						{/each}
					</ul>
				{/each}
			</section>
		{/each}
		{#if data.sheet.warnings.length}
			<section class="warning" aria-labelledby="before-h">
				<h2 id="before-h">Before you prep</h2>
				<ul>
					{#each data.sheet.warnings as w, i (i)}<li>{w}</li>{/each}
				</ul>
			</section>
		{/if}
	</section>
{/if}

<div class="actions">
	<button
		type="submit"
		form="prepform"
		formmethod="post"
		formaction={page.url.pathname + page.url.search}
		onpointerdown={cancelPending}
		onclick={cancelPending}
		onblur={() => (suppress = false)}
		disabled={submitting || (hydrated && !recipe)}
	>
		Mark prepped
	</button>
	<a class="textlink" href="/prep">Cancel</a>
</div>

<style>
	form,
	.sheet {
		max-width: 32rem;
	}
	.show.live {
		display: none;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		margin: 0;
	}
	.check input {
		margin: 0;
		width: 1.25rem;
		height: 1.25rem;
	}
	.sheet ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.set {
		margin: 1rem 0;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
	}
	h2 {
		font-size: 1.1rem;
		margin: 0.25rem 0;
	}
	h3 {
		font-size: 1rem;
		margin: 0.5rem 0 0;
	}
	.recipe {
		color: var(--accent);
	}
	.warning h2 {
		font-size: 1rem;
	}
	.warning ul {
		padding-left: 1.1rem;
		list-style: disc;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
		margin: 1rem 0;
	}
</style>
