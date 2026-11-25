<script lang="ts">
	import { enhance } from '$app/forms';
	import { UNITS, type Dimension, type UnitId } from '../../../../lib/units';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const dimensions: { id: Dimension; label: string; fallback: UnitId }[] = [
		{ id: 'mass', label: 'Weight', fallback: 'lb' },
		{ id: 'volume', label: 'Volume', fallback: 'cup' },
		{ id: 'count', label: 'Count', fallback: 'each' }
	];
	const unitsByDimension = (d: Dimension) =>
		(Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === d);

	// svelte-ignore state_referenced_locally
	let dimension = $state<Dimension>((form?.values?.dimension as Dimension) ?? 'mass');
	// svelte-ignore state_referenced_locally
	let unit = $state<string>(form?.values?.displayUnit ?? 'lb');
	const v = $derived(form?.values);
	const unitLabel = $derived(UNITS[unit as UnitId]?.label ?? 'unit');

	function pickDimension(e: Event) {
		dimension = (e.currentTarget as HTMLSelectElement).value as Dimension;
		unit = dimensions.find((d) => d.id === dimension)!.fallback;
	}
</script>

<svelte:head><title>Add item</title></svelte:head>

<h1>Add item</h1>

<form method="post" use:enhance>
	<label>
		Name
		<input name="name" required autocomplete="off" value={v?.name ?? ''} />
	</label>
	{#if form?.fields?.name}
		<p role="alert">
			{form.fields.name}
			{#if form.archivedId}
				- <a class="textlink" href="/inventory/{form.archivedId}">Open the archived item</a>
			{/if}
		</p>
	{/if}

	<label>
		Kind
		<select name="kind">
			<option value="ingredient" selected={(v?.kind ?? 'ingredient') === 'ingredient'}>
				Ingredient
			</option>
			<option value="packaging" selected={v?.kind === 'packaging'}>Packaging</option>
			<option value="supply" selected={v?.kind === 'supply'}>Supply</option>
		</select>
	</label>

	<label>
		Measured by
		<select name="dimension" value={dimension} onchange={pickDimension}>
			{#each dimensions as d (d.id)}
				<option value={d.id}>{d.label}</option>
			{/each}
		</select>
	</label>
	{#if form?.fields?.dimension}<p role="alert">{form.fields.dimension}</p>{/if}

	<label>
		Unit
		<select name="displayUnit" bind:value={unit}>
			{#each unitsByDimension(dimension) as u (u)}
				<option value={u}>{UNITS[u].label}</option>
			{/each}
		</select>
	</label>
	{#if form?.fields?.displayUnit}<p role="alert">{form.fields.displayUnit}</p>{/if}

	<label>
		Minimum to keep ({unitLabel}) <small>(optional)</small>
		<input name="minimum" inputmode="decimal" value={v?.minimum ?? ''} />
	</label>
	{#if form?.fields?.minimum}<p role="alert">{form.fields.minimum}</p>{/if}

	<label>
		On hand now ({unitLabel}) <small>(optional)</small>
		<input name="onHand" inputmode="decimal" value={v?.onHand ?? ''} />
	</label>
	{#if form?.fields?.onHand}<p role="alert">{form.fields.onHand}</p>{/if}

	<label>
		Cost per {unitLabel} <small>(optional)</small>
		<input name="cost" inputmode="decimal" value={v?.cost ?? ''} />
	</label>
	{#if form?.fields?.cost}<p role="alert">{form.fields.cost}</p>{/if}

	<details
		open={!!(
			v?.category ||
			v?.gramsPerCup ||
			v?.gramsPerEach ||
			form?.fields?.displayUnit ||
			form?.fields?.gramsPerCup ||
			form?.fields?.gramsPerEach
		)}
	>
		<summary>More options</summary>
		<label>
			Category
			<input name="category" list="categories" autocomplete="off" value={v?.category ?? ''} />
			<datalist id="categories">
				{#each data.categories as c (c)}<option value={c}></option>{/each}
			</datalist>
		</label>
		<label>
			1 cup weighs (g)
			<input name="gramsPerCup" inputmode="decimal" value={v?.gramsPerCup ?? ''} />
			<small>Lets you use cups and weights for the same item.</small>
		</label>
		{#if form?.fields?.gramsPerCup}<p role="alert">{form.fields.gramsPerCup}</p>{/if}
		<label>
			One weighs (g)
			<input name="gramsPerEach" inputmode="decimal" value={v?.gramsPerEach ?? ''} />
		</label>
		{#if form?.fields?.gramsPerEach}<p role="alert">{form.fields.gramsPerEach}</p>{/if}
	</details>

	<button type="submit">Add item</button>
	<a class="textlink" href="/inventory">Cancel</a>
</form>
