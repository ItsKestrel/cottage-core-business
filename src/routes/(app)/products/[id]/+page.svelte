<script lang="ts">
	import { enhance } from '$app/forms';
	import PhotoField from '../../../../lib/components/PhotoField.svelte';
	import ProductForm from '../ProductForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const v = $derived(form && 'values' in form ? form.values : undefined);
</script>

<svelte:head><title>{data.product.name}</title></svelte:head>

<p><a class="textlink" href="/products">Back to Products</a></p>
<div class="head">
	<h1>{data.product.name}</h1>
	{#if data.product.archived}<span class="badge">Archived</span>{/if}
</div>

<section aria-labelledby="cost-h">
	<h2 id="cost-h">Cost and margin</h2>
	{#if data.recipe}
		<p>
			Recipe: <a class="textlink" href="/recipes/{data.recipe.id}">
				{data.recipe.name}
			</a>{#if data.recipe.archived}
				<span class="dim"> (archived)</span>{/if}
		</p>
		<p>
			Cost per item: {data.recipe.costText}
			{#if data.recipe.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
		</p>
		{#if data.marginText !== null}
			<p>
				Margin: {data.marginText}{#if data.marginPercentText}
					({data.marginPercentText}){/if}
				{#if data.lowMargin}<span class="badge">Low margin</span>{/if}
			</p>
		{/if}
	{:else}
		<p>No recipe - stock and cost for bought-in items come in a later update</p>
	{/if}
</section>

<h2>Details</h2>
<ProductForm
	start={{
		name: v?.name ?? data.product.name,
		price: v?.price ?? data.product.priceInput,
		taxable: v ? v.taxable : data.product.taxable,
		forSale: v ? v.forSale : data.product.forSale,
		sortOrder: v?.sortOrder ?? data.product.sortOrder,
		color: v?.color ?? data.product.color
	}}
	colors={data.colors}
	fields={form && 'fields' in form ? form.fields : undefined}
	action="?/save"
	submitLabel="Save"
	saved={!!(form && 'ok' in form && form.ok)}
/>

<PhotoField
	src={data.product.hasPhoto ? `/products/${data.product.id}/photo` : null}
	alt="Photo of {data.product.name}"
	error={form && 'photoError' in form ? form.photoError : null}
/>

<div class="actions">
	{#if data.product.archived}
		<form method="post" action="?/restore" use:enhance>
			<button type="submit" class="alt">Restore</button>
		</form>
	{:else}
		<form method="post" action="?/archive" use:enhance>
			<button type="submit" class="alt">Archive</button>
		</form>
	{/if}
</div>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
	}
	.actions {
		margin-top: 1.5rem;
	}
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
</style>
