<script lang="ts">
	import SegRadio from '../../../../../lib/components/SegRadio.svelte';
	import { actionErrors, actionValues } from '../../../../../lib/item-page';
	import { enhance } from '../../../../../lib/backend/enhance';
	import MeasureSheet from './MeasureSheet.svelte';
	import { UNITS, type Dimension, type UnitId } from '../../../../../lib/units';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	const dimensions: { id: Dimension; label: string }[] = [
		{ id: 'count', label: 'Count' },
		{ id: 'mass', label: 'Weight' },
		{ id: 'volume', label: 'Volume' }
	];
	const kinds = [
		{ id: 'ingredient', label: 'Ingredient' },
		{ id: 'packaging', label: 'Packaging' },
		{ id: 'supply', label: 'Supply' }
	];
	const unitsByDimension = (d: Dimension) =>
		(Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === d);

	// A failed save comes back with what was typed, so nothing is lost without JavaScript either.
	const typed = $derived(actionValues(form, 'save'));
	const val = (name: string, fallback: string) => typed[name] ?? fallback;

	// Errors show only next to the form that produced them.
	const errs = (action: string) => actionErrors(form, action);

	// svelte-ignore state_referenced_locally
	let editDimension = $state<Dimension>((typed.dimension as Dimension) ?? data.edit.dimension);
	// svelte-ignore state_referenced_locally
	let editUnit = $state<string>(typed.displayUnit ?? data.edit.displayUnit);
	const unitLabel = $derived(UNITS[editUnit as UnitId]?.label ?? 'unit');

	// The dimension the switch sheet is asking about, while it is open.
	let sheetTo = $state<Dimension | null>(null);
	function pickMeasure(d: Dimension) {
		if (d === data.edit.dimension) return;
		if (data.measureSheet) {
			sheetTo = d;
			return;
		}
		// Nothing recorded yet, so the normal Save switches it.
		editDimension = d;
		editUnit = unitsByDimension(d)[0];
	}

	// A measure change reloads the same page, so the form follows the item's new measure.
	const measureKey = $derived(`${data.edit.dimension}|${data.edit.displayUnit}`);
	// svelte-ignore state_referenced_locally
	let seenMeasure = measureKey;
	$effect(() => {
		if (measureKey === seenMeasure) return;
		seenMeasure = measureKey;
		editDimension = data.edit.dimension;
		editUnit = data.edit.displayUnit;
	});

	let saving = $state(false);
	let busy = $state(false);
	const menuEnhance = () => {
		busy = true;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = false;
		};
	};
</script>

<svelte:head><title>Edit {data.item.name}</title></svelte:head>

<div class="top">
	<a class="textlink back" href="/inventory/{data.item.id}">← {data.item.name}</a>
	<details class="menu">
		<summary aria-label="More actions">⋯</summary>
		<div class="pop">
			{#if data.item.archived}
				<details class="confirm">
					<summary>Restore item</summary>
					<form method="post" action="?/restore" use:enhance={menuEnhance}>
						<p>Bring {data.item.name} back into your lists?</p>
						<button type="submit" disabled={busy}>Confirm</button>
					</form>
				</details>
			{:else}
				<details class="confirm">
					<summary>Archive item</summary>
					<form method="post" action="?/archive" use:enhance={menuEnhance}>
						<p>Hide {data.item.name} from your lists? Its history stays.</p>
						<button type="submit" disabled={busy}>Confirm</button>
					</form>
				</details>
			{/if}
		</div>
	</details>
	<button type="submit" form="edit-form" disabled={saving}>Save</button>
</div>
<h1>Edit item</h1>

<form
	id="edit-form"
	method="post"
	action="?/save"
	use:enhance={() => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	}}
>
	<div class="grid">
		<div class="col">
			<section class="card" aria-labelledby="c-item">
				<h2 id="c-item">Item</h2>
				<label>
					Name
					<input name="name" required autocomplete="off" value={val('name', data.item.name)} />
				</label>
				{#if errs('save').name}<p role="alert">{errs('save').name}</p>{/if}

				{#if !data.made}
					<div class="field" role="radiogroup" aria-labelledby="kind-l">
						<span id="kind-l">Kind</span>
						<SegRadio
							name="kind"
							options={kinds.map((k) => ({ value: k.id, label: k.label }))}
							value={val('kind', data.item.kind)}
						/>
					</div>
				{/if}

				<label>
					Category <small>(optional)</small>
					<input
						name="category"
						list="categories"
						autocomplete="off"
						value={val('category', data.item.category ?? '')}
					/>
					<datalist id="categories">
						{#each data.categories as c (c)}<option value={c}></option>{/each}
					</datalist>
				</label>
			</section>

			{#if data.made}
				<section class="card" aria-labelledby="c-measure">
					<h2 id="c-measure">Measure</h2>
					<p>
						Measured by
						<strong>
							{dimensions.find((d) => d.id === data.edit.dimension)?.label ?? 'Batch'}
						</strong>
						· Shown in
						<strong>
							{UNITS[data.edit.displayUnit as UnitId]?.label ?? data.edit.displayUnit}
						</strong>
					</p>
					<small>Made items are measured the way their recipe stage stores them.</small>
				</section>
			{:else}
				<section class="card" aria-labelledby="c-measure">
					<h2 id="c-measure">Measure</h2>
					<div class="measure" role="group" aria-labelledby="measured-by">
						<span id="measured-by">Measured by</span>
						{#if data.canChangeMeasure}
							<div class="seg">
								{#each dimensions as d (d.id)}
									<button
										type="button"
										aria-pressed={editDimension === d.id}
										onclick={() => pickMeasure(d.id)}
									>
										{d.label}
									</button>
								{/each}
							</div>
							<input type="hidden" name="dimension" value={editDimension} />
						{:else}
							<input type="hidden" name="dimension" value={data.edit.dimension} />
							<strong>
								{dimensions.find((d) => d.id === data.edit.dimension)?.label ?? 'Batch'}
							</strong>
							<small>Made items are measured the way their recipe stage stores them.</small>
						{/if}
					</div>
					{#if errs('save').dimension}<p role="alert">{errs('save').dimension}</p>{/if}

					<label>
						Unit
						<select name="displayUnit" bind:value={editUnit}>
							{#each unitsByDimension(editDimension) as u (u)}
								<option value={u}>{UNITS[u].label}</option>
							{/each}
						</select>
					</label>
					{#if errs('save').displayUnit}<p role="alert">{errs('save').displayUnit}</p>{/if}
				</section>
			{/if}
		</div>

		<div class="col">
			<section class="card" aria-labelledby="c-stock">
				<h2 id="c-stock">Stock and cost</h2>
				<label>
					Minimum to keep ({unitLabel}) <small>(optional)</small>
					<input name="minimum" inputmode="decimal" value={val('minimum', data.edit.minimum)} />
				</label>
				{#if errs('save').minimum}<p role="alert">{errs('save').minimum}</p>{/if}

				<label>
					Purchases averaged for cost <small>(optional)</small>
					<input
						name="costWindow"
						inputmode="numeric"
						placeholder={String(data.edit.defaultWindow)}
						value={val('costWindow', data.edit.costWindow)}
					/>
					<small>Leave blank to use the business setting ({data.edit.defaultWindow})</small>
				</label>
				{#if errs('save').costWindow}<p role="alert">{errs('save').costWindow}</p>{/if}

				<label class="check">
					<input type="checkbox" name="noCost" checked={data.edit.noCost} />
					No cost
				</label>
				<small>Counts as $0 in every cost. Purchases are still recorded.</small>
				<label class="check">
					<input type="checkbox" name="untracked" checked={data.edit.untracked} />
					Don't track stock
				</label>
				<small>Left off counts, low stock, the shopping list and inventory value.</small>
			</section>

			<section class="card" aria-labelledby="c-conv">
				<h2 id="c-conv">Conversions</h2>
				<label>
					1 cup weighs (g) <small>(optional)</small>
					<input
						name="gramsPerCup"
						inputmode="decimal"
						value={val('gramsPerCup', data.edit.gramsPerCup)}
					/>
				</label>
				{#if errs('save').gramsPerCup}<p role="alert">{errs('save').gramsPerCup}</p>{/if}
				{#if errs('save').gramsPerMl}<p role="alert">{errs('save').gramsPerMl}</p>{/if}

				<label>
					One weighs (g) <small>(optional)</small>
					<input
						name="gramsPerEach"
						inputmode="decimal"
						value={val('gramsPerEach', data.edit.gramsPerEach)}
					/>
				</label>
				{#if errs('save').gramsPerEach}<p role="alert">{errs('save').gramsPerEach}</p>{/if}
				<p class="note">Lets recipes use cups and weights for the same item.</p>
			</section>
		</div>
	</div>
</form>

{#if sheetTo}
	<MeasureSheet
		name={data.item.name}
		from={data.edit.dimension}
		to={sheetTo}
		gramsPerCup={data.edit.gramsPerCup}
		gramsPerEach={data.edit.gramsPerEach}
		onclose={() => (sheetTo = null)}
	/>
{/if}

<style>
	.top {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.back {
		margin-right: auto;
		text-decoration: none;
	}
	.menu {
		position: relative;
	}
	.menu > summary {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-alt);
		cursor: pointer;
		list-style: none;
		font-weight: 700;
	}
	.menu > summary::-webkit-details-marker {
		display: none;
	}
	.pop {
		position: absolute;
		right: 0;
		z-index: 10;
		width: 14rem;
		margin-top: 0.25rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
	}
	.confirm > summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
	}
	.confirm p {
		margin: 0.25rem 0 0.5rem;
		font-size: 0.9rem;
	}
	h1 {
		margin: 0.25rem 0 0.75rem;
	}
	.grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0 1rem;
		align-items: start;
	}
	@media (min-width: 640px) {
		.grid {
			grid-template-columns: 1fr 1fr;
		}
	}
	.col {
		min-width: 0;
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		margin: 0 0 1rem;
		background: var(--bg);
	}
	.card h2 {
		margin: 0 0 0.5rem;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-dim);
	}
	.card label input:not([type='radio']),
	.card select {
		width: 100%;
	}
	.note {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-dim);
	}
	.measure,
	.field {
		margin: 0.75rem 0;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
		margin: 0.25rem 0;
	}
	.seg button {
		flex: 1;
		min-height: 44px;
		margin: 0;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 44px;
		margin: 0;
	}
	.check input {
		width: 1.4rem;
		height: 1.4rem;
		margin: 0;
	}
	.check + small {
		display: block;
		margin-bottom: 0.75rem;
	}
</style>
