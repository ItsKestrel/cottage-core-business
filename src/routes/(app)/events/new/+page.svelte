<script lang="ts">
	import EventForm from '../EventForm.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
</script>

<svelte:head><title>New event</title></svelte:head>

<h1>New event</h1>
<EventForm
	action="?"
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
	pastEvents={data.pastEvents}
	cancelHref={data.cancelHref}
/>
