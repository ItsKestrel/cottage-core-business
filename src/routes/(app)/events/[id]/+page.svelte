<script lang="ts">
	import { enhance } from '$app/forms';
	import EventForm from '../EventForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let archiving = $state(false);
</script>

<svelte:head><title>Edit event</title></svelte:head>

<p><a class="textlink" href="/events">Back to Events</a></p>
<h1>Edit event</h1>
<EventForm
	action="?/save"
	values={{ ...data.values, ...form?.values }}
	fields={form?.fields}
	submitLabel="Save"
	saved={form?.success === true}
/>

<form
	method="post"
	action="?/archive"
	use:enhance={() => {
		archiving = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				archiving = false;
			}
		};
	}}
>
	<button type="submit" class="secondary" disabled={archiving}>Archive event</button>
</form>
