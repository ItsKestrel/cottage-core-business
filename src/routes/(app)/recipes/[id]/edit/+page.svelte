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
	links={data.links}
	currency={data.currency}
	categories={data.categories}
	view={data.view}
	heading="Edit recipe"
	start={parseDraft(form?.recipeJson) ?? data.draft}
	fields={form?.fields}
	submitLabel="Save recipe"
	cancelHref="/recipes/{data.id}"
/>
