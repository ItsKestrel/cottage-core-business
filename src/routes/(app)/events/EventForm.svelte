<script lang="ts">
	import { enhance } from '../../../lib/backend/enhance';
	import type { ActionResult } from '$app/forms';
	import { onMount } from 'svelte';
	import type { EventFormValues } from '../../../lib/core/events/form';

	let {
		action,
		values,
		fields,
		submitLabel,
		cancelHref,
		pastEvents = [],
		onresult,
		oncancel
	}: {
		action: string;
		values: EventFormValues;
		fields?: Record<string, string>;
		submitLabel: string;
		cancelHref: string;
		/** New only: events to start from; picking one fills the form with the date left blank. */
		pastEvents?: { id: string; label: string; values: EventFormValues }[];
		/** In a sheet: handles the action's result itself (redirect, failure) instead of the page. */
		onresult?: (result: ActionResult) => void | Promise<void>;
		/** In a sheet: Cancel closes it instead of following cancelHref. */
		oncancel?: () => void;
	} = $props();

	// Bound, so what is typed before the page's script loads survives hydration.
	/* svelte-ignore state_referenced_locally */
	let v = $state({ ...values });
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	let posting = $state(false);
	let pastId = $state('');
	function startFrom(id: string) {
		const p = pastEvents.find((e) => e.id === id);
		if (p) v = { ...p.values, date: '' };
	}
</script>

<form
	method="post"
	{action}
	data-hydrated={hydrated ? 'true' : undefined}
	use:enhance={() => {
		posting = true;
		return async ({ result, update }) => {
			try {
				if (onresult) await onresult(result);
				else await update({ reset: false });
			} finally {
				posting = false;
			}
		};
	}}
>
	{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
		></button>{/if}
	{#if hydrated && pastEvents.length}
		<label>
			Start from a past event
			<select bind:value={pastId} onchange={() => startFrom(pastId)}>
				<option value="">Choose an event</option>
				{#each pastEvents as e (e.id)}<option value={e.id}>{e.label}</option>{/each}
			</select>
		</label>
	{/if}

	<label>
		Name
		<input name="name" required bind:value={v.name} />
	</label>
	{#if fields?.name}<p role="alert">{fields.name}</p>{/if}

	<label>
		Date
		<input name="date" type="date" required bind:value={v.date} />
	</label>
	{#if fields?.date}<p role="alert">{fields.date}</p>{/if}

	<div class="times">
		<label>
			Start
			<input name="startTime" type="time" bind:value={v.startTime} />
		</label>
		<label>
			End
			<input name="endTime" type="time" bind:value={v.endTime} />
		</label>
	</div>
	{#if fields?.endTime}<p role="alert">{fields.endTime}</p>{/if}

	<label>
		Location
		<input name="location" bind:value={v.location} />
	</label>

	<label>
		Booth fee
		<input name="boothFee" inputmode="decimal" placeholder="25.00" bind:value={v.boothFee} />
	</label>
	{#if fields?.boothFee}<p role="alert">{fields.boothFee}</p>{/if}

	<label>
		Tax rate for this event (%)
		<input
			name="taxRatePercent"
			inputmode="decimal"
			placeholder="Blank uses the default rate"
			bind:value={v.taxRatePercent}
		/>
	</label>
	{#if fields?.taxRate}<p role="alert">{fields.taxRate}</p>{/if}

	<label>
		Notes
		<textarea name="notes" rows="3" bind:value={v.notes}></textarea>
	</label>

	<div class="acts">
		<button type="submit" disabled={posting}>{submitLabel}</button>
		{#if oncancel}
			<button type="button" class="btn alt" onclick={oncancel}>Cancel</button>
		{:else}
			<a class="btn alt" href={cancelHref}>Cancel</a>
		{/if}
	</div>
</form>

<style>
	label input,
	label select,
	label textarea {
		width: 100%;
		min-width: 0;
	}
	.times {
		display: flex;
		gap: 0.75rem;
	}
	.times label {
		flex: 1;
		min-width: 0;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.guard {
		position: absolute;
		width: 0;
		height: 0;
		padding: 0;
		border: 0;
		overflow: hidden;
	}
</style>
