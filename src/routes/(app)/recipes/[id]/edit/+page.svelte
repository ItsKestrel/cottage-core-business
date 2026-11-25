<script lang="ts">
	import RecipeEditor, { parseDraft } from '../../RecipeEditor.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Edit {data.name}</title></svelte:head>

<p><a class="textlink" href="/recipes/{data.id}">Back to {data.name}</a></p>
<RecipeEditor
	items={data.items}
	allUnits={data.allUnits}
	products={data.products}
	currency={data.currency}
	marginWarningPercent={data.marginWarningPercent}
	heading="Edit recipe"
	start={parseDraft(form?.recipeJson) ?? data.draft}
	fields={form?.fields}
	submitLabel="Save recipe"
	cancelHref="/recipes/{data.id}"
/>
