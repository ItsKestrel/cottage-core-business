<script lang="ts">
	import { enhance } from '../../../lib/backend/enhance';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { withBack } from '../../../lib/back-link';
	import { parseAmount } from '../../../lib/amount';
	import { amountNumber, shownText, typedBase, unitPlural } from '../../../lib/lot-amount';
	import { toast } from '../../../lib/toast.svelte';
	import type { ActionDataOf } from '../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	type Lot = PageProps['data']['sections'][number]['lots'][number];
	type Pick = { lot: Lot; qtyBase: number };

	const EPSILON = 1e-9;
	const LOCATIONS = [
		{ id: 'pantry', label: 'Pantry' },
		{ id: 'fridge', label: 'Fridge' },
		{ id: 'freezer', label: 'Freezer' }
	] as const;
	const placeText = (l: string) => LOCATIONS.find((x) => x.id === l)?.label ?? l;
	const numberText = (base: number, lot: Lot) =>
		amountNumber(base / lot.shown.factor, lot.shown.label);

	let hydrated = $state(false);

	// After a save: say what was stored once, then drop ?made= so a reload doesn't repeat it.
	onMount(() => {
		hydrated = true;
		const stored = data.stored;
		if (!stored) return;
		toast.show(
			stored.warnings.length
				? { message: stored.message, details: stored.warnings, tone: 'warning' }
				: { message: stored.message, tone: 'info' }
		);
		const url = new URL(page.url.href);
		url.searchParams.delete('made');
		goto(url, { state: page.state, shallow: true, replace: true });
	});

	// Where the session starts: lots from one stage, each with how much is used.
	let picked = $state<{ stageId: string; lots: Pick[] } | null>(null);

	// The open sheet: how much of a lot, how many batches from scratch, another lot from the
	// same stage, or a lot's actions.
	type Sheet =
		| { kind: 'amount'; stageId: string; lot: Lot }
		| { kind: 'scratch' }
		| { kind: 'more'; stageId: string }
		| { kind: 'menu'; lot: Lot }
		| { kind: 'move' | 'count' | 'toss'; lot: Lot };
	let sheet = $state<Sheet | null>(null);
	let amount = $state('');
	let amountError = $state<string | null>(null);
	let reason = $state('');
	let moveTo = $state('fridge');
	let busy = $state(false);
	let sheetEl: HTMLElement | undefined = $state();

	async function open(s: Sheet) {
		sheet = s;
		amountError = null;
		if (s.kind === 'amount') amount = numberText(s.lot.remainingBase, s.lot);
		if (s.kind === 'scratch') amount = '1';
		if (s.kind === 'count') amount = numberText(s.lot.remainingBase, s.lot);
		if (s.kind === 'move') moveTo = s.lot.location;
		if (s.kind === 'toss') reason = '';
		await tick();
		const first = sheetEl?.querySelector<HTMLElement>('input:not([type=radio]), button');
		first?.focus();
		if (first instanceof HTMLInputElement) first.select();
	}
	const close = () => (sheet = null);

	const sectionOf = (stageId: string) => data.sections.find((s) => s.stageId === stageId);
	const unpicked = (stageId: string) =>
		(sectionOf(stageId)?.lots ?? []).filter(
			(l) => !(picked?.stageId === stageId && picked.lots.some((p) => p.lot.id === l.id))
		);

	function useAmount(stageId: string, lot: Lot) {
		// All of the lot typed back as shown (1675 g reads "1.68" kg) is exactly all of it.
		const qtyBase = typedBase(amount, lot.shown, [lot.remainingBase]);
		if (qtyBase === null || !(qtyBase > 0)) return (amountError = 'Enter how much you are using');
		if (qtyBase > lot.remainingBase + EPSILON)
			return (amountError = `That is more than the lot holds (${shownText(lot.remainingBase, lot.shown)})`);
		const pick = { lot, qtyBase: Math.min(qtyBase, lot.remainingBase) };
		// Lots from another stage start over: a session starts from one stage.
		if (picked?.stageId !== stageId) picked = { stageId, lots: [pick] };
		else
			picked.lots = picked.lots.some((p) => p.lot.id === lot.id)
				? picked.lots.map((p) => (p.lot.id === lot.id ? pick : p))
				: [...picked.lots, pick];
		close();
	}

	function removePick(id: string) {
		if (!picked) return;
		const lots = picked.lots.filter((p) => p.lot.id !== id);
		picked = lots.length ? { stageId: picked.stageId, lots } : null;
	}

	const keepBack = (url: string) => (data.back ? withBack(url, data.back) : url);
	const sessionUrl = $derived(
		picked
			? keepBack(
					`/make/${data.recipe.id}/session?` +
						new URLSearchParams([
							['from', picked.stageId],
							...picked.lots.map((p) => ['lot', `${p.lot.id}:${p.qtyBase}`])
						]).toString()
				)
			: null
	);

	function startScratch() {
		const n = parseAmount(amount);
		if (n === null || !(n > 0)) return (amountError = 'Enter how many batches');
		void goto(keepBack(`/make/${data.recipe.id}/session?from=scratch&batches=${n}`));
	}

	function onSheetKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		}
	}

	const pickedText = (p: Pick) =>
		p.qtyBase >= p.lot.remainingBase - EPSILON
			? shownText(p.qtyBase, p.lot.shown)
			: `${numberText(p.qtyBase, p.lot)} of ${shownText(p.lot.remainingBase, p.lot.shown)}`;

	// A lot action: the sheet closes once it's done; a refusal stays on it with its message.
	const lotSubmit = () => {
		busy = true;
		return async ({
			result,
			update
		}: {
			result: { type: string };
			update: (o?: { reset?: boolean }) => Promise<void>;
		}) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') {
				if (picked) picked = null;
				close();
			}
		};
	};
	const sheetError = $derived(
		form && 'message' in form && sheet && 'lot' in sheet && form.lot === sheet.lot.id
			? form.message
			: null
	);
</script>

<svelte:head><title>Make {data.recipe.name}</title></svelte:head>

<div class="start" data-hydrated={hydrated ? 'true' : undefined}>
	<div class="top">
		<a class="back" href={data.backHref}>
			<span aria-hidden="true">&larr;&nbsp;</span>{data.backText}
		</a>
		<a class="back" href="/sessions">History</a>
	</div>
	<h1>{data.recipe.name}</h1>
	{#if data.recipe.metaText}<p class="meta">{data.recipe.metaText}</p>{/if}

	{#each data.sections as s (s.stageId)}
		<section aria-labelledby="sec-{s.stageId}">
			<h2 id="sec-{s.stageId}">
				{s.stageName}{#if s.recipeName}<span class="from-recipe">
						&middot; {s.recipeName}
					</span>{/if}
			</h2>
			{#if s.lots.length === 0}
				<p class="none">None on hand</p>
			{:else}
				<ul class="lots">
					{#each s.lots as l (l.id)}
						{@const chosen = picked?.lots.find((p) => p.lot.id === l.id)}
						<li class="lot" class:chosen>
							<button
								type="button"
								class="use"
								aria-label="{shownText(l.remainingBase, l.shown)}, {l.dateText}, {placeText(
									l.location
								)}"
								onclick={() => open({ kind: 'amount', stageId: s.stageId, lot: l })}
							>
								<span>
									<b>{shownText(l.remainingBase, l.shown)}</b>
									<small>{l.dateText}</small>
								</span>
								<span class="tag {l.location}">{placeText(l.location)}</span>
							</button>
							<button
								type="button"
								class="more"
								aria-label="More for {shownText(l.remainingBase, l.shown)}, {l.dateText}"
								onclick={() => open({ kind: 'menu', lot: l })}
							>
								&hellip;
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/each}

	{#if data.finished}
		<section aria-labelledby="sec-finished">
			<h2 id="sec-finished">{data.finished.stageName}</h2>
			<p class="none">{data.finished.amountText} on hand &middot; ready to package</p>
		</section>
	{/if}

	{#if picked}
		{@const p = picked}
		<section class="using" aria-label="Starting from">
			<h2>Using</h2>
			<ul>
				{#each p.lots as pick (pick.lot.id)}
					<li>
						<span>
							{pickedText(pick)}
							<small>{pick.lot.dayText}, {placeText(pick.lot.location)}</small>
						</span>
						<button
							type="button"
							class="x"
							aria-label="Don't use {shownText(pick.lot.remainingBase, pick.lot.shown)}, {pick.lot
								.dateText}"
							onclick={() => removePick(pick.lot.id)}
						>
							&times;
						</button>
					</li>
				{/each}
			</ul>
			{#if unpicked(p.stageId).length}
				<button
					type="button"
					class="add"
					onclick={() => open({ kind: 'more', stageId: p.stageId })}
				>
					+ add another
				</button>
			{/if}
			<a class="btn" href={sessionUrl}>Continue</a>
		</section>
	{/if}

	<button
		type="button"
		class="btn"
		class:ghost={!!picked}
		onclick={() => open({ kind: 'scratch' })}
	>
		Start from scratch
	</button>
	<p class="note">Tapping a lot asks how much you're using; the rest stays in stock.</p>
</div>

{#if sheet}
	{@const s = sheet}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="sheet-wrap" onclick={(e) => e.target === e.currentTarget && close()}>
		<div
			class="sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="sheet-h"
			tabindex="-1"
			bind:this={sheetEl}
			onkeydown={onSheetKey}
		>
			{#if s.kind === 'amount'}
				<h2 id="sheet-h">How much are you using?</h2>
				<p class="note">{shownText(s.lot.remainingBase, s.lot.shown)} &middot; {s.lot.dateText}</p>
				<form
					onsubmit={(e) => {
						e.preventDefault();
						useAmount(s.stageId, s.lot);
					}}
				>
					<label class="field">
						<span>Amount</span>
						<span class="amt">
							<input class="inp" inputmode="decimal" autocomplete="off" bind:value={amount} />
							{unitPlural(s.lot.shown.label)}
						</span>
					</label>
					{#if amountError}<p class="err" role="alert">{amountError}</p>{/if}
					<button type="submit" class="btn">Use</button>
					<button type="button" class="btn ghost" onclick={close}>Cancel</button>
				</form>
			{:else if s.kind === 'scratch'}
				<h2 id="sheet-h">How many batches?</h2>
				<form
					onsubmit={(e) => {
						e.preventDefault();
						startScratch();
					}}
				>
					<label class="field">
						<span>Batches</span>
						<input class="inp" inputmode="decimal" autocomplete="off" bind:value={amount} />
					</label>
					<p class="note">Fractions are fine: 1/2, 1 1/2.</p>
					{#if amountError}<p class="err" role="alert">{amountError}</p>{/if}
					<button type="submit" class="btn">Continue</button>
					<button type="button" class="btn ghost" onclick={close}>Cancel</button>
				</form>
			{:else if s.kind === 'more'}
				<h2 id="sheet-h">Add another lot</h2>
				<ul class="lots">
					{#each unpicked(s.stageId) as l (l.id)}
						<li class="lot">
							<button
								type="button"
								class="use"
								onclick={() => open({ kind: 'amount', stageId: s.stageId, lot: l })}
							>
								<span>
									<b>{shownText(l.remainingBase, l.shown)}</b>
									<small>{l.dateText}</small>
								</span>
								<span class="tag {l.location}">{placeText(l.location)}</span>
							</button>
						</li>
					{/each}
				</ul>
				<button type="button" class="btn ghost" onclick={close}>Cancel</button>
			{:else if s.kind === 'menu'}
				<h2 id="sheet-h">
					{shownText(s.lot.remainingBase, s.lot.shown)} &middot; {s.lot.dateText}
				</h2>
				<button type="button" class="btn ghost" onclick={() => open({ kind: 'move', lot: s.lot })}>
					Move
				</button>
				<button type="button" class="btn ghost" onclick={() => open({ kind: 'count', lot: s.lot })}>
					Count
				</button>
				<button type="button" class="btn ghost" onclick={() => open({ kind: 'toss', lot: s.lot })}>
					Toss
				</button>
				<button type="button" class="btn ghost" onclick={close}>Cancel</button>
			{:else}
				<form method="post" action="?/{s.kind}" use:enhance={lotSubmit}>
					<input type="hidden" name="lot" value={s.lot.id} />
					{#if s.kind === 'move'}
						<h2 id="sheet-h">Move {shownText(s.lot.remainingBase, s.lot.shown)}</h2>
						<div class="field">
							<span id="move-to">Where?</span>
							<span class="seg" role="radiogroup" aria-labelledby="move-to">
								{#each LOCATIONS as loc (loc.id)}
									<label>
										<input type="radio" name="to" value={loc.id} bind:group={moveTo} />{loc.label}
									</label>
								{/each}
							</span>
						</div>
						<button type="submit" class="btn" disabled={busy}>Save</button>
					{:else if s.kind === 'count'}
						<h2 id="sheet-h">Count {s.lot.dateText.toLowerCase()}</h2>
						<label class="field">
							<span>How much is left?</span>
							<span class="amt">
								<input
									class="inp"
									name="amount"
									inputmode="decimal"
									autocomplete="off"
									bind:value={amount}
								/>
								{unitPlural(s.lot.shown.label)}
							</span>
						</label>
						<button type="submit" class="btn" disabled={busy}>Save</button>
					{:else}
						<h2 id="sheet-h">Toss {shownText(s.lot.remainingBase, s.lot.shown)}</h2>
						<label class="field">
							<span>Why?</span>
							<input
								class="inp reason"
								name="reason"
								autocomplete="off"
								placeholder="Freezer burn"
								bind:value={reason}
							/>
						</label>
						<button type="submit" class="btn" disabled={busy}>Toss</button>
					{/if}
					{#if sheetError}<p class="err" role="alert">{sheetError}</p>{/if}
					<button type="button" class="btn ghost" onclick={close}>Cancel</button>
				</form>
			{/if}
		</div>
	</div>
{/if}

<style>
	.top {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}
	h2 {
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
		margin: 1rem 0 0.4rem;
	}
	.from-recipe {
		color: var(--text-dim);
	}
	.lots {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.lot {
		display: flex;
		align-items: stretch;
		margin-bottom: 0.4rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
	}
	.lot.chosen {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.lot button {
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.use {
		flex: 1;
		min-width: 0;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.55rem 0.7rem;
		text-align: left;
	}
	.use b {
		font-size: 1rem;
	}
	.use small,
	.using small {
		display: block;
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.more {
		flex: none;
		width: 44px;
		border-left: 1px solid var(--border) !important;
		font-size: 1.1rem;
		color: var(--text-dim) !important;
	}
	.none {
		margin: 0;
		padding: 0.1rem 0.15rem 0.3rem;
		color: var(--text-dim);
		font-style: italic;
		font-size: 0.9rem;
	}
	.using {
		margin-top: 1rem;
		padding: 0.6rem 0.75rem;
		border-radius: 8px;
		background: var(--accent-soft);
	}
	.using h2 {
		margin-top: 0;
	}
	.using ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.using li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	.x,
	.add {
		min-height: 44px;
		border: 0;
		background: transparent;
		color: var(--accent);
		font: inherit;
		cursor: pointer;
	}
	.x {
		min-width: 44px;
		font-size: 1.2rem;
	}
	.add {
		padding: 0;
		font-weight: 600;
	}
	.reason {
		width: 12rem;
		text-align: left;
	}
	.note {
		margin-top: 0.4rem;
	}
</style>
