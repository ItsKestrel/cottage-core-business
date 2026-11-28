<script lang="ts">
	import OrderSteps from '../OrderSteps.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>New order</title></svelte:head>

<OrderSteps
	mode="new"
	menu={data.products}
	recipes={data.recipes}
	savedDiscounts={data.savedDiscounts}
	tax={data.tax}
	currency={data.currency}
	dueByDate={data.dueByDate}
	today={data.today}
	cancelHref="/orders"
	fields={form?.fields}
/>
