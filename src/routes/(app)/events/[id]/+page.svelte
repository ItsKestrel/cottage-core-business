<script lang="ts">
	import { enhance } from '$app/forms';
	import EventForm from '../EventForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let archiving = $state(false);
	let recording = $state(false);
	const saveForm = $derived(form && ('values' in form || 'success' in form) ? form : null);
	const boothError = $derived(form && 'boothFeeError' in form ? form.boothFeeError : null);
</script>

<svelte:head><title>Edit event</title></svelte:head>

<p><a class="textlink" href="/events">Back to Events</a></p>
<h1>Edit event</h1>

{#if data.boothFee?.recorded}
	<p class="booth"><a class="textlink" href={data.boothFee.href}>Booth fee recorded</a></p>
{:else if data.boothFee}
	<form
		class="booth"
		method="post"
		action="?/boothFee"
		use:enhance={() => {
			recording = true;
			return async ({ update }) => {
				try {
					await update({ reset: false });
				} finally {
					recording = false;
				}
			};
		}}
	>
		<button type="submit" class="secondary" disabled={recording}>
			Record booth fee ({data.boothFee.text}) as an expense
		</button>
	</form>
{/if}
{#if boothError}<p role="alert">{boothError}</p>{/if}

<EventForm
	action="?/save"
	values={{
		...data.values,
		...(saveForm && 'values' in saveForm ? saveForm.values : {})
	}}
	fields={saveForm && 'fields' in saveForm ? saveForm.fields : undefined}
	submitLabel="Save"
	saved={!!saveForm && 'success' in saveForm && saveForm.success === true}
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

<style>
	.booth {
		margin: 0 0 1rem;
	}
</style>
