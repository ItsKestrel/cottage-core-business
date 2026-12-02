<script lang="ts">
	import RecipeEditor, { parseDraft } from '../RecipeEditor.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>New recipe</title></svelte:head>

<p><a class="textlink" href="/recipes">Back to Recipes</a></p>
<RecipeEditor
	items={data.items}
	allUnits={data.allUnits}
	links={data.links}
	currency={data.currency}
	categories={data.categories}
	view={data.view}
	heading="New recipe"
	start={parseDraft(form?.recipeJson)}
	fields={form?.fields}
	submitLabel="Save recipe"
	cancelHref="/recipes"
/>
