<script lang="ts">
	import { enhance } from '../../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import ProductForm from '../../ProductForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const v = $derived(form && 'values' in form ? form.values : undefined);
</script>

<svelte:head><title>Edit {data.product.name}</title></svelte:head>

<p><a class="textlink" href="/products/{data.product.id}">Back to {data.product.name}</a></p>
<h1>Edit product</h1>

<ProductForm
	start={{
		name: v?.name ?? data.product.name,
		price: v?.price ?? data.product.priceInput,
		taxable: v ? v.taxable : data.product.taxable,
		forSale: v ? v.forSale : data.product.forSale,
		sortOrder: v?.sortOrder ?? data.product.sortOrder,
		color: v?.color ?? data.product.color,
		lines: v?.lines ?? data.lines
	}}
	colors={data.colors}
	contentChoices={data.contentChoices}
	packagingChoices={data.packagingChoices}
	fields={form && 'fields' in form ? form.fields : undefined}
	action="?/save"
	submitLabel="Save"
	cancelHref="/products/{data.product.id}"
	stockAvgCents={data.stockAvgCents}
	photoSrc={data.product.hasPhoto ? `/products/${data.product.id}/photo` : null}
	currency={data.currency}
/>

{#if data.product.hasPhoto}
	<form method="post" action="?/removePhoto" use:enhance>
		<button type="submit" class="alt">Remove photo</button>
	</form>
{/if}
<hr />
{#if data.product.archived}
	<form method="post" action="?/restore" use:enhance>
		<button type="submit" class="alt">Restore</button>
	</form>
{:else}
	<form method="post" action="?/archive" use:enhance>
		<button type="submit" class="alt">Archive</button>
	</form>
{/if}
