<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { batchPreview, preCheckKits } from '../../../../lib/batch-form';
	import { formatMoney } from '../../../../lib/money';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// What was typed survives a refused save (form), Back from step 2, and a reload (the URL).
	// svelte-ignore state_referenced_locally
	const restored = form?.values;
	// svelte-ignore state_referenced_locally
	const start = restored ?? data.values;
	// What was picked or typed before the page went live; hydrating would put the server's back.
	// This works because the script runs before Svelte reconciles the DOM, and only while
	// id="batchform" is unique (on client navigation from another page it is absent: null).
	const early = (() => {
		if (typeof document === 'undefined') return null;
		const f = document.getElementById('batchform');
		if (!(f instanceof HTMLFormElement)) return null;
		const field = (name: string) => {
			const el = f.elements.namedItem(name);
			return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el : null;
		};
		const batchesEl = field('batches');
		return {
			recipe: field('recipe')?.value ?? start.recipe,
			// Read-only while kits are ticked: it shows their sum, not a typed value.
			batches:
				batchesEl && !(batchesEl as HTMLInputElement).readOnly ? batchesEl.value : start.batches,
			kitIds: [...f.querySelectorAll<HTMLInputElement>('input[name="kit"]')]
				.filter((b) => b.checked)
				.map((b) => b.value),
			madeCount: field('madeCount')?.value ?? start.madeCount,
			frozenCount: field('frozenCount')?.value ?? start.frozenCount,
			date: field('date')?.value ?? start.date
		};
	})();
	const first = early ?? start;
	// Untouched defaults follow the recipe and batches; typed values are kept.
	let batchesTyped = $state(!!restored || first.batches !== start.batches);
	// A recipe picked before the page went live gets its own defaults and kits now.
	const repicked = first.recipe !== start.recipe;
	// svelte-ignore state_referenced_locally
	const firstRecipe = data.recipes.find((r) => r.id === first.recipe);
	const firstKits = firstRecipe?.kits ?? [];
	const firstBatches =
		// svelte-ignore state_referenced_locally
		repicked && !batchesTyped && firstRecipe ? String(firstRecipe.multiplier) : first.batches;
	// Kits no longer waiting (used meanwhile, or from a refused save) are dropped.
	const firstChecked = repicked
		? preCheckKits(firstKits, Number(firstBatches) || 1)
		: first.kitIds.filter((id) => firstKits.some((k) => k.id === id));
	// A restored made count that is just the default keeps following the batches.
	const firstUsed = firstKits.filter((k) => firstChecked.includes(k.id));
	const firstMult = firstUsed.length
		? firstUsed.reduce((sum, k) => sum + k.batches, 0)
		: Number(firstBatches);
	const firstDefault = firstRecipe ? String(firstRecipe.yieldCount * firstMult) : '';
	let recipe = $state(first.recipe);
	let batches = $state(firstBatches);
	let checked = $state<string[]>(firstChecked);
	let made = $state(first.madeCount);
	let madeTyped = $state(first.madeCount !== '' && first.madeCount !== firstDefault);
	let frozen = $state(first.frozenCount);
	let date = $state(first.date);
	// A refused save comes back on step 2 with everything that was sent.
	let step = $state<1 | 2>(restored ? 2 : 1);

	const fields = $derived<Record<string, string>>(form?.fields ?? {});
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		if (repicked || checked.length !== first.kitIds.length) syncUrl();
	});

	const whole = (text: string) => (/^[0-9]+$/.test(text.trim()) ? Number(text) : NaN);
	const chosen = $derived(data.recipes.find((r) => r.id === recipe));
	const kits = $derived(chosen?.kits ?? []);
	const usedKits = $derived(kits.filter((k) => checked.includes(k.id)));
	const kitSum = $derived(usedKits.reduce((sum, k) => sum + k.batches, 0));
	const mult = $derived(usedKits.length ? kitSum : whole(batches));
	const multOk = $derived(Number.isInteger(mult) && mult >= 1 && mult <= 100);
	const preview = $derived(chosen ? batchPreview(chosen.lines, usedKits, mult, whole(made)) : null);
	const perItemText = $derived(
		preview?.perItemCents == null
			? '-'
			: `about ${formatMoney(Math.round(preview.perItemCents), data.currency, 'en-US')}`
	);
	const stepOneErrors = $derived(
		['recipe', 'batches', 'kit'].flatMap((k) => (fields[k] ? [fields[k]] : []))
	);

	let madeInput = $state<HTMLInputElement>();
	let nextButton = $state<HTMLButtonElement>();

	/** The URL holds the recipe and kits only, so a reload keeps step 1. */
	function syncUrl() {
		const url = new URL(page.url.href);
		url.search = '';
		if (recipe) url.searchParams.set('recipe', recipe);
		// Only kits still on the list; a stale id would come back on reload otherwise.
		for (const k of usedKits) url.searchParams.append('kit', k.id);
		if (url.href !== page.url.href) goto(url, { state: page.state, shallow: true, replace: true });
	}

	function pickRecipe(id: string) {
		recipe = id;
		const r = data.recipes.find((x) => x.id === id);
		if (!batchesTyped) batches = String(r?.multiplier ?? 1);
		checked = r ? preCheckKits(r.kits, whole(batches) || 1) : [];
		syncUrl();
	}

	function toggleKit(id: string, on: boolean) {
		checked = on ? [...checked, id] : checked.filter((k) => k !== id);
		syncUrl();
	}

	async function next(e: MouseEvent) {
		// Before the page is live this button reloads step 1 with what was typed.
		if (!hydrated) return;
		e.preventDefault();
		if (!chosen || !multOk) return;
		if (!madeTyped) made = String(chosen.yieldCount * mult);
		step = 2;
		await tick();
		madeInput?.focus();
		madeInput?.select();
	}

	async function back() {
		step = 1;
		await tick();
		nextButton?.focus();
	}

	// A post in flight disables Record batch, so a double tap records once.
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
		// Enter in a field never records a batch; on step 1 it goes to step 2.
		if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
			e.preventDefault();
			if (step === 1) nextButton?.click();
		}
	}
</script>

<svelte:head><title>Record batch</title></svelte:head>

<h1>Record batch</h1>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
	id="batchform"
	data-hydrated={hydrated}
	method="get"
	action="/batches/new"
	{onkeydown}
	{onsubmit}
>
	<section class="step" hidden={step !== 1} aria-label="Step 1 of 2">
		<label>
			Recipe
			<select name="recipe" bind:value={() => recipe, pickRecipe}>
				<option value="">Choose a recipe</option>
				{#each data.recipes as r (r.id)}
					<option value={r.id}>{r.name}</option>
				{/each}
			</select>
		</label>
		{#if fields.recipe}<p role="alert">{fields.recipe}</p>{/if}

		{#if kits.length}
			<fieldset class="kits">
				<legend>Use prep kits</legend>
				{#each kits as k (k.id)}
					<label class="check">
						<input
							type="checkbox"
							name="kit"
							value={k.id}
							checked={checked.includes(k.id)}
							onchange={(e) => toggleKit(k.id, e.currentTarget.checked)}
						/>
						{k.text}
					</label>
				{/each}
			</fieldset>
		{/if}
		{#if fields.kit}<p role="alert">{fields.kit}</p>{/if}

		<label>
			Batches
			{#if usedKits.length}
				<input
					name="batches"
					inputmode="numeric"
					readonly
					value={kitSum}
					aria-describedby="kit-note"
				/>
			{:else}
				<input
					name="batches"
					inputmode="numeric"
					autocomplete="off"
					bind:value={batches}
					oninput={() => (batchesTyped = true)}
				/>
			{/if}
		</label>
		{#if usedKits.length}<p class="dim" id="kit-note">Set by the prep kits</p>{/if}
		{#if fields.batches}
			<p role="alert">{fields.batches}</p>
		{:else if hydrated && chosen && !multOk}
			<p role="alert">Batches must be a whole number from 1 to 100</p>
		{/if}

		<div class="actions">
			<!-- The form's first button, so Enter before the page is live reloads step 1. -->
			<button
				type="submit"
				bind:this={nextButton}
				disabled={hydrated && (!chosen || !multOk)}
				onclick={next}
			>
				Next
			</button>
			<a class="textlink" href="/batches">Cancel</a>
		</div>
	</section>

	<section class="step" hidden={step !== 2} aria-label="Step 2 of 2">
		{#if chosen}
			<p class="summary">
				<strong>{chosen.name}</strong>
				<span class="dim">
					- {mult}
					{mult === 1 ? 'batch' : 'batches'}{usedKits.length ? ' from prep kits' : ''}
				</span>
			</p>
		{/if}
		{#each stepOneErrors as msg (msg)}<p role="alert">{msg}</p>{/each}

		<label>
			How many came out?
			<input
				name="madeCount"
				inputmode="numeric"
				autocomplete="off"
				bind:this={madeInput}
				bind:value={made}
				oninput={() => (madeTyped = true)}
			/>
		</label>
		{#if fields.madeCount}<p role="alert">{fields.madeCount}</p>{/if}

		<label>
			Freeze some now
			<input name="frozenCount" inputmode="numeric" autocomplete="off" bind:value={frozen} />
		</label>
		{#if fields.frozenCount}<p role="alert">{fields.frozenCount}</p>{/if}

		<label>
			Date
			<input name="date" type="date" bind:value={date} />
		</label>
		{#if fields.occurredAt}<p role="alert">{fields.occurredAt}</p>{/if}

		{#if preview}
			<p class="cost">
				Cost per item {perItemText}
				{#if preview.missingCost}<span class="badge">Cost incomplete</span>{/if}
			</p>
			{#if preview.warnings.length}
				<section class="warning" aria-label="Warnings">
					<ul>
						{#each preview.warnings as w (w)}<li>{w}</li>{/each}
					</ul>
				</section>
			{/if}
		{/if}

		<div class="actions">
			<button type="button" class="secondary" onclick={back}>Back</button>
			<button
				type="submit"
				formmethod="post"
				formaction={page.url.pathname + page.url.search}
				disabled={submitting}
			>
				Record batch
			</button>
		</div>
	</section>
</form>

<style>
	form {
		max-width: 32rem;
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
	.kits {
		margin: 0.75rem 0;
		padding: 0.25rem 0.75rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		min-width: 0;
	}
	.kits legend {
		font-weight: 600;
		padding: 0 0.25rem;
	}
	input[readonly] {
		background: var(--surface-alt);
	}
	.dim {
		color: var(--text-dim);
	}
	#kit-note {
		margin-top: -0.25rem;
	}
	.summary {
		overflow-wrap: anywhere;
	}
	.cost {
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
	.warning ul {
		margin: 0;
		padding-left: 1.1rem;
	}
	button.secondary {
		background: var(--accent-soft);
		color: var(--text);
	}
	button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
		margin: 1rem 0;
	}
</style>
