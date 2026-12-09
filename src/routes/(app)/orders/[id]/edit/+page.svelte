<script lang="ts">
	import OrderSteps from '../../OrderSteps.svelte';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
</script>

<svelte:head><title>Edit {data.order.title}</title></svelte:head>

<OrderSteps
	mode="edit"
	menu={data.products}
	recipes={data.recipes}
	savedDiscounts={data.savedDiscounts}
	tax={data.tax}
	currency={data.currency}
	dueByDate={data.dueByDate}
	today={data.today}
	values={data.values}
	step={data.step}
	title={data.order.title}
	locked={data.order.locked}
	cancelHref="/orders/{data.order.id}"
	fields={form?.fields}
/>
