<script lang="ts">
	import EventForm from '../../EventForm.svelte';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
</script>

<svelte:head><title>Edit event</title></svelte:head>

<p><a class="textlink" href={data.cancelHref}>&larr; {data.name}</a></p>
<h1>Edit event</h1>

<EventForm
	action="?"
	values={{ ...data.values, ...form?.values }}
	fields={form?.fields}
	submitLabel="Save"
	cancelHref={data.cancelHref}
/>
