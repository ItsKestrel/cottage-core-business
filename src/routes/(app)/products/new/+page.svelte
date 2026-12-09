<script lang="ts">
	import ProductForm from '../ProductForm.svelte';
	import type { PageProps } from './$types';
	import type { ActionDataOf } from '../../../../lib/backend/types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const v = $derived(form?.values);
</script>

<svelte:head><title>New product</title></svelte:head>

<p><a class="textlink" href="/products">Back to Products</a></p>
<h1>New product</h1>

<ProductForm
	start={{
		name: v?.name ?? '',
		price: v?.price ?? '',
		taxable: v ? v.taxable : true,
		forSale: v ? v.forSale : true,
		sortOrder: v?.sortOrder ?? '0',
		color: v?.color ?? '',
		lines: v?.lines ?? []
	}}
	colors={data.colors}
	contentChoices={data.contentChoices}
	packagingChoices={data.packagingChoices}
	fields={form?.fields}
	submitLabel="Save product"
	cancelHref="/products"
	stockAvgCents={data.stockAvgCents}
	photoSrc={null}
	currency={data.currency}
/>
