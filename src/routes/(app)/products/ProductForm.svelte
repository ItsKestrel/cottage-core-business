<script lang="ts">
	import { enhance } from '$app/forms';
	import ProductLinesEditor from './ProductLinesEditor.svelte';

	type Start = {
		name: string;
		price: string;
		taxable: boolean;
		forSale: boolean;
		sortOrder: string;
		color: string;
		lines: {
			key: string;
			kind: 'content' | 'packaging';
			itemId: string;
			amount: string;
			unit: string;
		}[];
	};
	let {
		start,
		colors,
		contentChoices,
		packagingChoices,
		fields,
		action = undefined,
		submitLabel,
		cancelHref = undefined,
		saved = false
	}: {
		start: Start;
		colors: { id: string; label: string; hex: string }[];
		contentChoices: Parameters<typeof ProductLinesEditor>[1]['contentChoices'];
		packagingChoices: Parameters<typeof ProductLinesEditor>[1]['packagingChoices'];
		fields?: Record<string, string>;
		action?: string;
		submitLabel: string;
		cancelHref?: string;
		saved?: boolean;
	} = $props();

	// svelte-ignore state_referenced_locally
	let name = $state(start.name);
	// svelte-ignore state_referenced_locally
	let price = $state(start.price);
	// svelte-ignore state_referenced_locally
	let taxable = $state(start.taxable);
	// svelte-ignore state_referenced_locally
	let forSale = $state(start.forSale);
	// svelte-ignore state_referenced_locally
	let sortOrder = $state(start.sortOrder);
	// svelte-ignore state_referenced_locally
	let color = $state(start.color);
	// svelte-ignore state_referenced_locally
	let lines = $state(start.lines.map((l) => ({ ...l })));
</script>

<form
	method="post"
	{action}
	use:enhance={() =>
		async ({ update }) => {
			await update({ reset: false });
		}}
>
	<label>
		Name
		<input name="name" required autocomplete="off" bind:value={name} />
	</label>
	{#if fields?.name}<p role="alert">{fields.name}</p>{/if}

	<label>
		Price
		<input name="price" inputmode="decimal" autocomplete="off" required bind:value={price} />
	</label>
	{#if fields?.price}<p role="alert">{fields.price}</p>{/if}

	<label class="check">
		<input type="checkbox" name="taxable" bind:checked={taxable} />
		Taxable
	</label>
	<label class="check">
		<input type="checkbox" name="forSale" bind:checked={forSale} />
		For sale
	</label>

	<label>
		Sort order
		<input name="sortOrder" type="number" step="1" bind:value={sortOrder} />
	</label>
	{#if fields?.sortOrder}<p role="alert">{fields.sortOrder}</p>{/if}

	<fieldset>
		<legend>Color</legend>
		<div class="swatches">
			<label class="swatch none">
				<input type="radio" name="color" value="" bind:group={color} />
				<span>None</span>
			</label>
			{#each colors as c (c.id)}
				<label class="swatch" style="--sw: {c.hex}">
					<input type="radio" name="color" value={c.hex} bind:group={color} />
					<span>{c.label}</span>
				</label>
			{/each}
		</div>
	</fieldset>
	{#if fields?.color}<p role="alert">{fields.color}</p>{/if}

	<ProductLinesEditor bind:lines {contentChoices} {packagingChoices} {fields} />

	<div class="actions">
		<button type="submit" class="primary">{submitLabel}</button>
		{#if cancelHref}<a class="btn" href={cancelHref}>Cancel</a>{/if}
		{#if saved}<span role="status" class="dim">Saved</span>{/if}
	</div>
</form>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 44px;
	}
	.check input {
		width: 1.4rem;
		height: 1.4rem;
	}
	fieldset {
		border: 0;
		padding: 0;
		margin: 0.75rem 0;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.swatch {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		padding: 0 0.8rem;
		border-radius: 8px;
		border: 2px solid var(--border);
		background: var(--sw, var(--surface-alt));
		color: var(--text);
		cursor: pointer;
	}
	.swatch:not(.none) {
		color: #fff;
	}
	.swatch.none {
		color: var(--text);
	}
	.swatch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		cursor: pointer;
	}
	.swatch:has(input:checked) {
		outline: 3px solid var(--text);
		outline-offset: 2px;
		font-weight: 700;
	}
	.swatch:has(input:focus-visible) {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		margin-top: 1rem;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		text-decoration: none;
	}
	.dim {
		color: var(--text-dim);
	}
</style>
