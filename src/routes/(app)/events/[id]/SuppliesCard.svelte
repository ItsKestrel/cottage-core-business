<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import ItemCombobox from '../../../../lib/components/ItemCombobox.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import SegRadio from '../../../../lib/components/SegRadio.svelte';
	import { actionErrors, actionValues } from '../../../../lib/item-page';
	import type { SupplyChoice, SupplyView } from '../../../../lib/core/events/supplies';

	let {
		supplies,
		choices,
		due,
		form,
		act
	}: {
		supplies: SupplyView[];
		choices: SupplyChoice[];
		/** The event's day has come: lines are taken as they are added. */
		due: boolean;
		form: unknown;
		/** An action URL that keeps the page's own params. */
		act: (name: string) => string;
	} = $props();

	const BACK = [
		{ value: '4', label: 'All' },
		{ value: '3', label: '¾' },
		{ value: '2', label: '½' },
		{ value: '1', label: '¼' },
		{ value: '0', label: 'None' }
	] as const;

	const options = $derived(choices.map((c) => ({ id: c.id, label: c.name })));
	const untaken = $derived(supplies.filter((s) => !s.taken).length);

	// The sheet edits one line ('new' adds one); a failed post reopens it with what was typed.
	const failed = (): string | null => {
		if (Object.keys(actionErrors(form, 'addSupply')).length) return 'new';
		if (Object.keys(actionErrors(form, 'editSupply')).length)
			return actionValues(form, 'editSupply').supplyId ?? null;
		return null;
	};
	let editing = $state<string | null>(untrack(failed));
	let itemId = $state('');
	let newName = $state('');
	let containers = $state('1');
	let qtyEach = $state('');
	let unit = $state('each');

	const unitChoices = $derived(
		choices.find((c) => c.id === itemId)?.unitOptions ?? [{ id: 'each', label: 'each' }]
	);
	const pick = (id: string) => {
		const c = choices.find((x) => x.id === id);
		if (c && !c.unitOptions.some((u) => u.id === unit)) unit = c.displayUnit;
	};

	const fill = (s: SupplyView | null, typed: Record<string, string> = {}) => {
		itemId = typed.itemId ?? s?.itemId ?? '';
		newName = '';
		containers = typed.containers ?? String(s?.containers ?? 1);
		qtyEach = typed.qtyEach ?? (s ? String(s.qtyEach) : '');
		unit = typed.unit ?? s?.unit ?? 'each';
	};
	const action = $derived(editing === 'new' ? 'addSupply' : 'editSupply');
	const errs = $derived(actionErrors(form, action));
	const lineErrs = $derived({
		...actionErrors(form, 'cameBack'),
		...actionErrors(form, 'removeSupply'),
		...actionErrors(form, 'takeSupplies')
	});
	untrack(() => {
		const f = failed();
		if (f) fill(supplies.find((s) => s.id === f) ?? null, actionValues(form, action));
	});
	$effect(() => {
		const f = failed();
		if (f)
			untrack(() => {
				editing = f;
				fill(supplies.find((s) => s.id === f) ?? null, actionValues(form, action));
			});
	});

	const open = (s: SupplyView | null) => {
		editing = s?.id ?? 'new';
		fill(s);
	};
	const close = () => (editing = null);

	/** A taken line whose Remove asks first: it puts the stock back and clears what came back. */
	let removing = $state<SupplyView | null>(null);

	let pending = $state<string | null>(null);
	const track =
		(key: string, done?: () => void): SubmitFunction =>
		() => {
			pending = key;
			return async ({ result, update }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') done?.();
				} finally {
					pending = null;
				}
			};
		};

	/** The came-back choices save as soon as every container has one. */
	const submitOnChange = (e: Event) => {
		const f = (e.currentTarget as HTMLElement).closest('form');
		if (!f) return;
		const chosen = new FormData(f);
		for (let i = 0; i < Number(f.dataset.containers); i++) if (!chosen.has(`q${i}`)) return;
		f.requestSubmit();
	};
</script>

<section class="card" aria-labelledby="supplies-h">
	<div class="head">
		<h2 id="supplies-h">Supplies</h2>
		{#if untaken > 0 && !due}
			<form method="post" action={act('takeSupplies')} use:enhance={track('take')}>
				<button type="submit" class="alt" disabled={pending !== null}>Mark taken</button>
			</form>
		{/if}
		<button type="button" class="alt" onclick={() => open(null)}>+ Add supply</button>
	</div>
	{#if supplies.length === 0}
		<p class="dim">Toppings, napkins, sample cups: anything you bring that isn't sold.</p>
	{/if}
	{#if lineErrs.supply || lineErrs.cameBack}
		<p role="alert">{lineErrs.supply ?? lineErrs.cameBack}</p>
	{/if}
	<ul>
		{#each supplies as s (s.id)}
			<li>
				<div class="line">
					<span class="what">
						<b>{s.name}</b> <span class="dim">· {s.amountText}</span>
						{#if s.taken}<span class="tag">Taken</span>{/if}
					</span>
					<span class="acts">
						{#if !s.taken}
							<button type="button" class="alt" onclick={() => open(s)}>Edit</button>
						{/if}
						{#if s.taken}
							<button
								type="button"
								class="alt"
								aria-label="Remove {s.name}"
								disabled={pending !== null}
								onclick={() => (removing = s)}
							>
								Remove
							</button>
						{:else}
							<form method="post" action={act('removeSupply')} use:enhance={track(`rm-${s.id}`)}>
								<input type="hidden" name="supplyId" value={s.id} />
								<button
									type="submit"
									class="alt"
									aria-label="Remove {s.name}"
									disabled={pending !== null}
								>
									Remove
								</button>
							</form>
						{/if}
					</span>
				</div>
				{#if s.shortText}<p class="warn">{s.shortText}</p>{/if}
				{#if s.taken}
					<form
						method="post"
						action={act('cameBack')}
						use:enhance={track(`back-${s.id}`)}
						class="back"
						data-containers={s.containers}
					>
						<input type="hidden" name="supplyId" value={s.id} />
						{#each { length: s.containers } as _, i (i)}
							<div class="container" onchange={submitOnChange} role="presentation">
								<span class="dim">
									{s.containers === 1 ? 'Came back' : `Container ${i + 1} came back`}
								</span>
								<SegRadio
									name="q{i}"
									options={BACK}
									value={s.cameBack ? String(s.cameBack[i]) : undefined}
									label="{s.name}, container {i + 1}, came back"
								/>
							</div>
						{/each}
						<noscript><button type="submit" class="alt">Save</button></noscript>
					</form>
					<p class="dim">{s.usedText ?? 'Came back not recorded'}</p>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<Sheet
	title={editing === 'new' ? 'Add supply' : 'Edit supply'}
	open={editing !== null}
	onclose={close}
>
	<form method="post" action={act(action)} use:enhance={track(action, close)}>
		{#if editing !== 'new'}<input type="hidden" name="supplyId" value={editing} />{/if}
		<input type="hidden" name="itemId" value={itemId} />
		<ItemCombobox {options} bind:value={itemId} bind:newName label="Item" onpick={pick} />
		{#if errs.item}<p role="alert">{errs.item}</p>{/if}
		<label>
			Containers
			<input name="containers" bind:value={containers} inputmode="numeric" autocomplete="off" />
		</label>
		{#if errs.containers}<p role="alert">{errs.containers}</p>{/if}
		<label for="supply-each">Each holds</label>
		<span class="each">
			<input
				id="supply-each"
				name="qtyEach"
				bind:value={qtyEach}
				inputmode="decimal"
				autocomplete="off"
			/>
			<select name="unit" bind:value={unit} aria-label="Unit">
				{#each unitChoices as u (u.id)}
					<option value={u.id}>{u.label}</option>
				{/each}
			</select>
		</span>
		{#if errs.qty}<p role="alert">{errs.qty}</p>{/if}
		{#if errs.unit}<p role="alert">{errs.unit}</p>{/if}
		{#if errs.supply}<p role="alert">{errs.supply}</p>{/if}
		{#if due}<p class="dim">The event's day has come: saving takes it out of stock.</p>{/if}
		<div class="buttons">
			<button type="submit" disabled={pending !== null}>Save</button>
			<button type="button" class="alt" onclick={close}>Cancel</button>
		</div>
	</form>
</Sheet>

<Sheet
	title={removing ? `Remove ${removing.name}?` : 'Remove'}
	open={removing !== null}
	onclose={() => (removing = null)}
>
	{#if removing}
		<p>What was taken goes back into stock, and what came back is cleared.</p>
		<form
			method="post"
			action={act('removeSupply')}
			use:enhance={track(`rm-${removing.id}`, () => (removing = null))}
		>
			<input type="hidden" name="supplyId" value={removing.id} />
			<div class="buttons">
				<button type="submit" disabled={pending !== null}>Remove</button>
				<button type="button" class="alt" onclick={() => (removing = null)}>Keep it</button>
			</div>
		</form>
	{/if}
</Sheet>

<style>
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.head h2 {
		margin: 0 auto 0 0;
		min-height: 44px;
		display: flex;
		align-items: center;
		font-size: 1rem;
	}
	.head form {
		margin: 0;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	li:last-child {
		border-bottom: 0;
	}
	.line {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.what {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.tag {
		margin-left: 0.25rem;
		font-size: 0.85rem;
		color: var(--ok, var(--text-dim));
	}
	.acts {
		display: flex;
		gap: 0.5rem;
	}
	.acts form {
		margin: 0;
	}
	.back {
		margin: 0.25rem 0 0;
	}
	.container {
		margin-top: 0.25rem;
	}
	.warn {
		margin: 0.25rem 0 0;
		color: var(--warn);
	}
	p {
		margin: 0.25rem 0 0;
	}
	form label {
		display: block;
		margin: 0.75rem 0 0.25rem;
	}
	.each {
		display: flex;
		gap: 0.5rem;
	}
	.each input {
		max-width: 8rem;
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	button,
	.alt {
		min-height: 44px;
	}
	.alt {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.dim {
		color: var(--text-dim);
	}
</style>
