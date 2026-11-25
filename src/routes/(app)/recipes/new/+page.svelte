<script lang="ts">
	import RecipeEditor, { parseDraft } from '../RecipeEditor.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>New recipe</title></svelte:head>

<p><a class="textlink" href="/recipes">Back to Recipes</a></p>
<h1>New recipe</h1>

<RecipeEditor
	items={data.items}
	allUnits={data.allUnits}
	products={data.products}
	currency={data.currency}
	start={parseDraft(form?.recipeJson)}
	fields={form?.fields}
	submitLabel="Save recipe"
	cancelHref="/recipes"
/>
