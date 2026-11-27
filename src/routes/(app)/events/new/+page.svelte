<script lang="ts">
	import EventForm from '../EventForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>New event</title></svelte:head>

<p><a class="textlink" href="/events">Back to Events</a></p>
<h1>New event</h1>
<EventForm
	action="?/default"
	values={{
		name: '',
		date: data.today,
		startTime: '',
		endTime: '',
		location: '',
		boothFee: '',
		taxRatePercent: '',
		notes: '',
		...form?.values
	}}
	fields={form?.fields}
	submitLabel="Save event"
/>
