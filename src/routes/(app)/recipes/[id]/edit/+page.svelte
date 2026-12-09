<script lang="ts">
	import RecipeEditor, { parseDraft } from '../../RecipeEditor.svelte';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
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
