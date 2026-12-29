<script lang="ts">
	import AppImage from '../../../../lib/components/AppImage.svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import { page } from '$app/state';
	import { onMount, tick, untrack } from 'svelte';
	import { safeBack, withBack } from '../../../../lib/back-link';
	import DayField from '../../../../lib/components/DayField.svelte';
	import { parseAmount } from '../../../../lib/amount';
	import { amountNumber, shownText, typedBase, unitPlural } from '../../../../lib/lot-amount';
	import { toast } from '../../../../lib/toast.svelte';
	import { formatQty } from '../../../../lib/units';
	import { perBatchCount } from '../../../../lib/make-batches';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	// Back goes to the starting screen, which remembers where that was reached from.
	const backHref = $derived.by(() => {
		const back = safeBack(page.url.searchParams.get('back'));
		const start = `/make/${data.recipe.id}`;
		return back ? withBack(start, back) : start;
	});

	type Stage = PageProps['data']['stages'][number];
	type Link = Stage['links'][number];
	type Line = Stage['lines'][number];
	type Stop = PageProps['data']['stops'][number];
	type Choice = PageProps['data']['linkChoices'][number];
	type Lot = Choice['lots'][number];

	const EPSILON = 1e-9;
	const LOCATIONS = [
		{ id: 'pantry', label: 'Pantry' },
		{ id: 'fridge', label: 'Fridge' },
		{ id: 'freezer', label: 'Freezer' }
	] as const;
	const placeText = (l: string) => LOCATIONS.find((x) => x.id === l)?.label ?? l;
	const lotNumber = (base: number, lot: Lot) =>
		amountNumber(base / lot.shown.factor, lot.shown.label);

	let hydrated = $state(false);
	const CHECK = 'Check before making';
	onMount(() => {
		hydrated = true;
		// Short ingredients and lines that can't be used: a warning, never a block.
		if (data.warnings.length)
			toast.show({ message: CHECK, details: data.warnings, tone: 'warning' });
	});

	// Ticks live only on this page: leaving records nothing.
	let ticked = $state<Record<string, boolean>>({});
	// Each stage's view of 2+ whole batches: 1 batch (a box per batch) or all. Unset: kits on 1.
	let oneBatch = $state<Record<string, boolean>>({});

	const stopsById = $derived(new Map(data.stops.map((s) => [s.stageId, s])));
	const choicesByKey = $derived(new Map(data.linkChoices.map((c) => [c.lineKey, c])));
	const lastStageId = $derived(data.stages.at(-1)?.stageId);
	const finish = $derived(lastStageId ? stopsById.get(lastStageId) : undefined);

	/** Every link in the plan, by line key, for its amount and batches. */
	const linksByKey = $derived.by(() => {
		const out = new Map<string, Link>();
		const walk = (stages: Stage[]) => {
			for (const s of stages)
				for (const l of s.links) {
					out.set(l.lineKey, l);
					walk(l.stages as Stage[]);
				}
		};
		walk(data.stages);
		return out;
	});

	// A linked item: use lots on hand (how much of each), or make it now (how many batches).
	type ChoiceState = { kind: 'use' | 'make'; amounts: Record<string, string>; batches: string };
	/** What each lot gives by default, oldest first, until the amount needed is covered. */
	function defaultTakes(c: Choice): { takes: Record<string, number>; left: number } {
		let left = c.neededBase;
		const takes: Record<string, number> = {};
		for (const lot of c.lots) {
			const take = Math.max(0, Math.min(left, lot.remainingBase));
			takes[lot.id] = take;
			left -= take;
		}
		return { takes, left };
	}
	function defaultChoice(c: Choice): ChoiceState {
		const { takes, left } = defaultTakes(c);
		const amounts: Record<string, string> = {};
		for (const lot of c.lots)
			amounts[lot.id] = takes[lot.id] > EPSILON ? lotNumber(takes[lot.id], lot) : '';
		const link = linksByKey.get(c.lineKey);
		const batches = Math.max(1, Math.ceil((link?.batches ?? 1) - EPSILON));
		return {
			kind: c.lots.length && left <= EPSILON ? 'use' : 'make',
			amounts,
			batches: String(batches)
		};
	}
	let choices = $state<Record<string, ChoiceState>>({});
	// Each choice keeps what was typed while the page's data stays the same start.
	$effect.pre(() => {
		const list = data.linkChoices;
		untrack(() => {
			const next: Record<string, ChoiceState> = {};
			for (const c of list) next[c.lineKey] = choices[c.lineKey] ?? defaultChoice(c);
			choices = next;
		});
	});

	/** How much bigger than the amount needed a linked recipe is being made. */
	function makeScale(link: Link, scale: number): number {
		const c = choices[link.lineKey];
		if (!c || c.kind !== 'make') return scale;
		const n = parseAmount(c.batches);
		return n && n > 0 && link.batches > 0 ? n / link.batches : scale;
	}

	const lineText = (l: Line, scale: number) =>
		`${formatQty(l.qty * scale)} ${l.unitLabel} ${l.itemName}`;

	/** A stage shown per batch: how many batches, and what one is called (kit or batch). */
	type Per = { n: number; word: string } | null;
	/** A linked item's amount: the total, plus one batch's share when the stage is per batch. */
	const needText = (link: Link, scale: number, per: Per) => {
		const total = `${formatQty(link.qty * scale)} ${link.unitLabel} ${link.itemName}`;
		if (!per) return total;
		const one = `${formatQty((link.qty * scale) / per.n)} ${link.unitLabel}`;
		return `${total} for all ${per.n} (${one} per ${per.word})`;
	};

	// The save posts to this page with its start (from, batches, lot) kept in the query.
	const saveAction = $derived(page.url.search ? `${page.url.search}&/save` : '?/save');

	// The stop sheet.
	let stop = $state<Stop | null>(null);
	let count = $state('');
	let location = $state('fridge');
	let separate = $state('1');
	let day = $state('');
	let busy = $state(false);
	let localError = $state<string | null>(null);
	let sheetEl: HTMLElement | undefined = $state();

	async function openStop(s: Stop) {
		// The check has been seen by now; it would cover the sheet's buttons.
		if (toast.current?.message === CHECK) toast.dismiss();
		stop = s;
		count =
			s.expectedBase === null ? '' : amountNumber(s.expectedBase / s.shown.factor, s.shown.label);
		location = s.defaultLocation;
		separate = '1';
		localError = null;
		await tick();
		const input = sheetEl?.querySelector<HTMLInputElement>('input[name=count]');
		input?.focus();
		input?.select();
	}
	const closeStop = () => {
		if (!busy) stop = null;
	};

	/** The choices as saveSession takes them, or the item whose amounts can't be read. */
	function linksPayload(): { links: Record<string, unknown> } | { bad: string } {
		const links: Record<string, unknown> = {};
		for (const c of data.linkChoices) {
			const st = choices[c.lineKey];
			if (!st) continue;
			if (st.kind === 'make') {
				const n = parseAmount(st.batches);
				if (n === null || !(n > 0)) return { bad: c.itemName };
				links[c.lineKey] = { kind: 'make', batches: n };
				continue;
			}
			const lots = [];
			const { takes } = defaultTakes(c);
			for (const lot of c.lots) {
				const text = (st.amounts[lot.id] ?? '').trim();
				if (text === '') continue;
				// The default or all of the lot typed back as shown (rounded) is exactly that.
				const qtyBase = typedBase(text, lot.shown, [takes[lot.id], lot.remainingBase]);
				if (qtyBase === null) return { bad: c.itemName };
				if (qtyBase > EPSILON) lots.push({ lotId: lot.id, qtyBase });
			}
			links[c.lineKey] = { kind: 'use', lots };
		}
		return { links };
	}
	const payload = $derived(stop ? linksPayload() : null);
	const linksJson = $derived(payload && 'links' in payload ? JSON.stringify(payload.links) : '{}');

	const expectedNote = (s: Stop) => {
		if (s.expectedBase === null) return 'Enter how much you made';
		const n = amountNumber(s.expectedBase / s.shown.factor, s.shown.label);
		return s.unitChanges
			? `Expected ${n} - counted in ${unitPlural(s.shown.label)} from here on`
			: `Expected ${n}`;
	};

	function onSheetKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeStop();
		}
	}
</script>

<svelte:head><title>Making {data.recipe.name}</title></svelte:head>

{#snippet lineRow(key: string, text: string)}
	<li>
		<label class="chk">
			<input type="checkbox" bind:checked={ticked[key]} />
			<span>{text}</span>
		</label>
	</li>
{/snippet}

{#snippet batchRow(key: string, text: string, n: number, word: string)}
	{@const keys = Array.from({ length: n }, (_, i) => `${key}#${i + 1}`)}
	<li class="batch-row" class:all-done={keys.every((k) => ticked[k])}>
		<span class="batch-text">{text}</span>
		<span class="boxes">
			{#each keys as k, i (k)}
				<label class="box">
					<input
						type="checkbox"
						aria-label="{text}, {word} {i + 1} of {n}"
						bind:checked={ticked[k]}
					/>
				</label>
			{/each}
		</span>
	</li>
{/snippet}

{#snippet stopButton(st: Stage)}
	{@const s = stopsById.get(st.stageId)}
	{#if s && st.stageId !== lastStageId}
		<button type="button" class="btn ghost" onclick={() => openStop(s)}>{s.label}</button>
	{/if}
{/snippet}

{#snippet choiceBlock(link: Link, c: Choice, scale: number, per: Per)}
	{@const st = choices[c.lineKey]}
	<div class="choice" role="group" aria-label={link.itemName}>
		<p class="need">
			<span aria-hidden="true">&#128279;</span>
			{needText(link, scale, per)}
		</p>
		{#if st}
			{#if c.lots.length}
				<span class="seg" role="radiogroup" aria-label="{link.itemName} from">
					<label><input type="radio" value="use" bind:group={st.kind} />Use on hand</label>
					<label><input type="radio" value="make" bind:group={st.kind} />Make it now</label>
				</span>
			{:else}
				<p class="note">None on hand - make it now.</p>
			{/if}
			{#if st.kind === 'use' && c.lots.length}
				<ul class="picks">
					{#each c.lots as lot (lot.id)}
						<li>
							<label>
								<span>
									{shownText(lot.remainingBase, lot.shown)}
									<small>{lot.dateText}, {placeText(lot.location)}</small>
								</span>
								<span class="amt">
									<input
										class="inp"
										inputmode="decimal"
										autocomplete="off"
										aria-label="Use from {shownText(lot.remainingBase, lot.shown)}, {lot.dateText}"
										bind:value={st.amounts[lot.id]}
									/>
									{unitPlural(lot.shown.label)}
								</span>
							</label>
						</li>
					{/each}
				</ul>
			{:else}
				<label class="field">
					<span>Batches to make</span>
					<input
						class="inp"
						inputmode="decimal"
						autocomplete="off"
						aria-label="Batches of {link.recipeName} to make"
						bind:value={st.batches}
					/>
				</label>
				<div class="inline">
					{#each link.stages as inner (inner.stageId)}
						{@render stageBlock(
							inner,
							makeScale(link, scale),
							true,
							link.batches * makeScale(link, scale)
						)}
					{/each}
				</div>
			{/if}
		{/if}
	</div>
{/snippet}

{#snippet stageBlock(st: Stage, scale: number, nested: boolean, batches: number)}
	{@const n = st.done ? null : perBatchCount(batches)}
	{@const per = n !== null && (oneBatch[st.stageId] ?? st.kit)}
	{@const word = st.kit ? 'kit' : 'batch'}
	{@const perOf = per && n !== null ? { n, word } : null}
	{#each st.links.filter((l) => l.chain) as link (link.lineKey)}
		{@const c = choicesByKey.get(link.lineKey)}
		{#if c && !st.done}
			{@render choiceBlock(link, c, scale, null)}
		{:else}
			{#each link.stages as inner (inner.stageId)}
				{@render stageBlock(inner, scale, nested, link.batches * scale)}
			{/each}
		{/if}
	{/each}
	<section
		class="stage"
		class:done={st.done}
		class:nested
		aria-label="{st.number !== null ? `${st.number} ` : ''}{st.name}{st.done ? ', done' : ''}"
	>
		<h2 class="st">
			<span>
				{#if st.number !== null}{st.number}&nbsp;&middot;&nbsp;{/if}{st.name}
			</span>{#if st.done}<span class="ok"> &#10003; done </span>{/if}
		</h2>
		{#if n !== null}
			<span class="seg per-switch" role="radiogroup" aria-label="{st.name} amounts">
				<label>
					<input
						type="radio"
						name="view-{st.stageId}"
						checked={per}
						onchange={() => (oneBatch[st.stageId] = true)}
					/>1 batch
				</label>
				<label>
					<input
						type="radio"
						name="view-{st.stageId}"
						checked={!per}
						onchange={() => (oneBatch[st.stageId] = false)}
					/>All {n}
				</label>
			</span>
			{#if per}
				<p class="per-note">
					Amounts for 1 batch &middot; {n}
					{word === 'kit' ? 'kits' : 'batches'}
				</p>
			{/if}
		{/if}
		{#snippet ingredient(l: Line)}
			{#if per && n !== null}
				{@render batchRow(`l${l.key}`, lineText(l, scale / n), n, word)}
			{:else}
				{@render lineRow(`l${l.key}`, lineText(l, scale))}
			{/if}
		{/snippet}
		{#if !st.done}
			{#if st.lines.length}
				<ul class="rows">
					{#each st.lines as l (l.key)}{@render ingredient(l)}{/each}
				</ul>
			{/if}
			{#each st.containers as ctr (ctr.number)}
				<h3 class="ctr">{ctr.number}: {ctr.name}</h3>
				<ul class="rows">
					{#each ctr.lines as l (l.key)}{@render ingredient(l)}{/each}
				</ul>
			{/each}
			{#each st.links.filter((l) => !l.chain) as link (link.lineKey)}
				{@const c = choicesByKey.get(link.lineKey)}
				{#if c}
					{@render choiceBlock(link, c, scale, perOf)}
				{:else}
					<div class="choice" role="group" aria-label={link.itemName}>
						<p class="need">
							{needText(link, scale, perOf)} &middot; made now
						</p>
						<div class="inline">
							{#each link.stages as inner (inner.stageId)}
								{@render stageBlock(inner, scale, true, link.batches * scale)}
							{/each}
						</div>
					</div>
				{/if}
			{/each}
			{#if st.steps.length}
				<ul class="rows steps">
					{#each st.steps as step, i (i)}{@render lineRow(`s${st.stageId}:${i}`, step)}{/each}
				</ul>
			{/if}
			{#if !nested}{@render stopButton(st)}{/if}
		{/if}
	</section>
{/snippet}

<div class="making" data-hydrated={hydrated ? 'true' : undefined}>
	<a class="back" href={backHref}><span aria-hidden="true">&larr;&nbsp;</span>Back</a>
	<h1>{data.recipe.name}</h1>
	<p class="meta">{data.metaText}</p>
	{#if data.order}
		<p class="for-order">
			For order <a href="/orders/{data.order.id}?tab=kitchen">{data.order.title}</a>
		</p>
	{/if}
	{#if data.recipe.photo}
		<AppImage class="photo" src="/make/{data.recipe.id}/photo" alt="Photo of {data.recipe.name}" />
	{/if}

	{#each data.stages as st (st.stageId)}{@render stageBlock(st, 1, false, data.batches)}{/each}

	{#if finish}
		<button type="button" class="btn" onclick={() => openStop(finish)}>{finish.label}</button>
	{/if}
</div>

{#if stop}
	{@const s = stop}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="sheet-wrap" onclick={(e) => e.target === e.currentTarget && closeStop()}>
		<div
			class="sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="stop-h"
			tabindex="-1"
			bind:this={sheetEl}
			onkeydown={onSheetKey}
		>
			<p class="note">Making &rsaquo; {s.outputName}</p>
			<h2 id="stop-h">Store {s.outputName}</h2>
			<form
				method="post"
				action={saveAction}
				use:enhance={({ cancel }) => {
					if (payload && 'bad' in payload) {
						localError = `Check how much ${payload.bad} you're using or making`;
						return cancel();
					}
					localError = null;
					busy = true;
					return async ({ update }) => {
						await update({ reset: false });
						busy = false;
					};
				}}
			>
				<input type="hidden" name="stop" value={s.stageId} />
				<input type="hidden" name="links" value={linksJson} />
				<label class="field">
					<span>How many?</span>
					<span class="amt">
						<input
							class="inp"
							name="count"
							inputmode="decimal"
							autocomplete="off"
							bind:value={count}
						/>
						{unitPlural(s.shown.label)}
					</span>
				</label>
				<p class="note expected">{expectedNote(s)}</p>
				<div class="field">
					<span id="where-h">Where?</span>
					<span class="seg" role="radiogroup" aria-labelledby="where-h">
						{#each LOCATIONS as loc (loc.id)}
							<label>
								<input
									type="radio"
									name="location"
									value={loc.id}
									bind:group={location}
								/>{loc.label}
							</label>
						{/each}
					</span>
				</div>
				<DayField today={data.today} bind:value={day} />
				{#if s.kit}
					<div class="field">
						<span id="sets-h">Sets</span>
						<span class="seg" role="radiogroup" aria-labelledby="sets-h">
							<label>
								<input type="radio" name="separateKits" value="1" bind:group={separate} />One set
								per batch
							</label>
							<label>
								<input type="radio" name="separateKits" value="0" bind:group={separate} />One
								combined set
							</label>
						</span>
					</div>
				{/if}
				<div class="field used">
					<span>Used</span>
					<span class="note">
						{#if data.used.length}
							{#each data.used as u, i (i)}
								{u.text}{#if u.stays}<br />{u.stays}{/if}{#if i < data.used.length - 1}<br />{/if}
							{/each}
						{:else}
							Ingredients for {amountNumber(data.batches, 'batch')}
							{data.batches > 0 && data.batches <= 1 ? 'batch' : 'batches'}
						{/if}
					</span>
				</div>
				{#if localError || form?.message}
					<p class="err" role="alert">{localError ?? form?.message}</p>
				{/if}
				<button type="submit" class="btn" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
				<button type="button" class="btn ghost" disabled={busy} onclick={closeStop}>Cancel</button>
			</form>
		</div>
	</div>
{/if}

<style>
	.for-order {
		margin: -0.25rem 0 0.75rem;
		font-weight: 700;
	}
	.for-order a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.making {
		font-size: 20px;
		line-height: 1.45;
	}
	.making :global(.photo) {
		display: block;
		max-width: 100%;
		max-height: 12rem;
		border-radius: 6px;
		margin: 0.5rem 0;
	}
	.stage {
		border-left: 3px solid var(--border);
		padding: 0.25rem 0 0.4rem 0.75rem;
		margin: 0.75rem 0;
	}
	.stage:not(.done):not(.nested) {
		border-color: var(--accent);
	}
	.stage.done {
		border-color: color-mix(in srgb, var(--badge-3) 50%, var(--border));
		color: var(--text-dim);
	}
	.stage.nested {
		margin: 0.4rem 0;
	}
	.st {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 0;
		font-size: 1em;
	}
	.ok {
		font-weight: 400;
		font-size: 0.75em;
		color: var(--badge-3);
	}
	.ctr {
		margin: 0.4rem 0 0;
		font-size: 0.8em;
		color: var(--accent);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.chk {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		min-height: 44px;
		padding: 0.2rem 0;
		cursor: pointer;
	}
	.chk input {
		flex: none;
		width: 28px;
		height: 28px;
		margin: 0.15rem 0 0;
		accent-color: var(--accent);
	}
	@media (pointer: coarse) {
		.chk input {
			width: 44px;
			height: 44px;
			margin: 0;
		}
	}
	.chk:has(input:checked) span {
		color: var(--text-dim);
		text-decoration: line-through;
	}
	.per-switch {
		margin: 0.25rem 0;
	}
	.per-note {
		margin: 0.25rem 0 0.4rem;
		font-size: 0.75em;
		color: var(--text-dim);
	}
	.batch-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.6rem;
		min-height: 44px;
		padding: 0.2rem 0;
	}
	.batch-text {
		flex: 1 1 12rem;
	}
	.all-done .batch-text {
		color: var(--text-dim);
		text-decoration: line-through;
	}
	.boxes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.box {
		display: inline-flex;
		cursor: pointer;
	}
	.box input {
		width: 28px;
		height: 28px;
		margin: 0;
		accent-color: var(--accent);
	}
	@media (pointer: coarse) {
		.box input {
			width: 44px;
			height: 44px;
		}
	}
	.choice {
		margin: 0.5rem 0;
		padding: 0.5rem 0.6rem;
		border: 1.5px dashed var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
	}
	.need {
		margin: 0 0 0.4rem;
		font-weight: 600;
	}
	.picks {
		list-style: none;
		margin: 0.5rem 0 0;
		padding: 0;
	}
	.picks label {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
		padding: 0.25rem 0;
	}
	.picks small {
		display: block;
		color: var(--text-dim);
		font-size: 0.75em;
	}
	.inline {
		margin-top: 0.25rem;
	}
	.sheet {
		font-size: 1rem;
	}
	.expected {
		margin-top: -0.4rem;
	}
	.used .note {
		text-align: right;
	}
</style>
