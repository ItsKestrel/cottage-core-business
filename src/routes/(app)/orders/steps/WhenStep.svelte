<script lang="ts">
	import { dayText } from '../../../../lib/order-text';
	import type { Draft } from '../draft';
	import DuePicker from './DuePicker.svelte';

	let {
		draft = $bindable(),
		dueByDate,
		today
	}: { draft: Draft; dueByDate: Record<string, string[]>; today: string } = $props();

	const TIMES = [
		{ label: '10 AM', value: '10:00' },
		{ label: '12 PM', value: '12:00' },
		{ label: '2 PM', value: '14:00' },
		{ label: '4 PM', value: '16:00' }
	];
	/* svelte-ignore state_referenced_locally */
	let other = $state(draft.dueTime !== '' && !TIMES.some((t) => t.value === draft.dueTime));

	function chip(value: string) {
		other = false;
		// Tapping the chosen time again takes it off: no time is fine.
		draft.dueTime = draft.dueTime === value ? '' : value;
	}
	const sameDay = $derived(dueByDate[draft.dueDate] ?? []);
</script>

<div class="when">
	<div class="date">
		<span class="lbl" aria-hidden="true">Due date</span>
		<DuePicker bind:value={draft.dueDate} {today} busy={dueByDate} />
		<label class="typed">
			<span class="lbl">Or type the due date</span>
			<input type="date" bind:value={draft.dueDate} />
		</label>
	</div>
	<div class="rest">
		<div role="group" aria-labelledby="time-l">
			<span class="lbl" id="time-l">Time (optional)</span>
			{#each TIMES as t (t.value)}
				<button
					type="button"
					class="chip"
					aria-pressed={!other && draft.dueTime === t.value}
					onclick={() => chip(t.value)}
				>
					{t.label}
				</button>
			{/each}
			<button
				type="button"
				class="chip"
				aria-pressed={other}
				onclick={() => {
					other = !other;
					if (!other) draft.dueTime = '';
				}}
			>
				Other…
			</button>
			{#if other}
				<label class="other">
					<span class="lbl">Other time</span>
					<input type="time" bind:value={draft.dueTime} />
				</label>
			{/if}
		</div>
		<fieldset class="out">
			<legend class="lbl">How it goes out</legend>
			<div class="seg">
				<label><input type="radio" value="pickup" bind:group={draft.fulfilment} />Pickup</label>
				<label><input type="radio" value="delivery" bind:group={draft.fulfilment} />Delivery</label>
			</div>
		</fieldset>
		<label>
			<span class="lbl">Pickup or delivery note (optional)</span>
			<input placeholder="e.g. side door, call on arrival" bind:value={draft.dueNote} />
		</label>
		{#if draft.dueDate}
			<p class="day" class:busy={sameDay.length > 0}>
				{dayText(draft.dueDate)} ·
				{sameDay.length ? `also due that day: ${sameDay.join(', ')}` : 'nothing else due that day'}
			</p>
		{/if}
	</div>
</div>

<style>
	.when {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem 1.5rem;
		align-items: flex-start;
	}
	.date {
		flex: 1 1 14rem;
		min-width: 0;
	}
	.rest {
		flex: 1 1 18rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	input:not([type='radio']) {
		display: block;
		width: 100%;
		margin-top: 0;
	}
	label {
		margin-bottom: 0;
	}
	.typed {
		margin-top: 0.5rem;
		max-width: 14rem;
	}
	.other {
		margin-top: 0.25rem;
		max-width: 12rem;
	}
	.out {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}
	.out legend {
		padding: 0;
	}
	.day {
		margin: 0;
		padding: 0.5rem 0.75rem;
		border-radius: 8px;
		border-left: 4px solid var(--badge-3);
		background: color-mix(in srgb, var(--badge-3) 12%, var(--bg));
	}
	.day.busy {
		border-left-color: var(--accent-2);
		background: color-mix(in srgb, var(--accent-2) 12%, var(--bg));
	}
</style>
