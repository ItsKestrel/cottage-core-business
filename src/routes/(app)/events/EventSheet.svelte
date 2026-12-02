<script lang="ts">
	import Sheet from '../../../lib/components/Sheet.svelte';
	import EventForm from './EventForm.svelte';
	import type { EventFormValues } from '../../../lib/server/events/form';
	import { goto, invalidateAll } from '$app/navigation';
	import { applyAction } from '$app/forms';
	import type { ActionResult } from '$app/forms';

	let {
		title,
		open,
		onclose,
		action,
		values,
		submitLabel,
		stay = false,
		pastEvents = []
	}: {
		title: string;
		open: boolean;
		onclose: () => void;
		/** The route whose default action saves the form. */
		action: string;
		values: EventFormValues;
		submitLabel: string;
		/** Edit: after saving, stay on this page (and its tab and back link) and reload its data. */
		stay?: boolean;
		/** New only: past events to start from. */
		pastEvents?: { id: string; label: string; values: EventFormValues }[];
	} = $props();

	let fields = $state<Record<string, string> | undefined>();
	let typed = $state<EventFormValues | undefined>();

	function close() {
		fields = undefined;
		typed = undefined;
		onclose();
	}

	async function result(r: ActionResult) {
		if (r.type === 'redirect') {
			close();
			if (stay) await invalidateAll();
			else await goto(r.location, { invalidateAll: true });
		} else if (r.type === 'failure') {
			fields = r.data?.fields as Record<string, string> | undefined;
			typed = r.data?.values as EventFormValues | undefined;
		} else {
			await applyAction(r);
			await invalidateAll();
		}
	}
</script>

<Sheet {title} {open} onclose={close}>
	<EventForm
		{action}
		values={{ ...values, ...typed }}
		{fields}
		{submitLabel}
		{pastEvents}
		cancelHref="/calendar"
		onresult={result}
		oncancel={close}
	/>
</Sheet>
