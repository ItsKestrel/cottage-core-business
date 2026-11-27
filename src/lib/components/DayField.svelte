<script lang="ts">
	import { tick, untrack } from 'svelte';

	// The day a record is for: "Today" until tapped, then a date (no later than today). A
	// backdated day is stored at noon by the server. Posts `date` only once it's open.
	let { today, value = $bindable('') }: { today: string; value?: string } = $props();

	let open = $state(untrack(() => value !== '' && value !== today));
	let input: HTMLInputElement | undefined = $state();

	async function reveal() {
		if (!value) value = today;
		open = true;
		await tick();
		input?.focus();
	}
</script>

<div class="day">
	<span id="day-h">Day</span>
	{#if open}
		<input
			bind:this={input}
			class="date"
			type="date"
			name="date"
			max={today}
			aria-labelledby="day-h"
			bind:value
		/>
	{:else}
		<button type="button" class="today" aria-describedby="day-h" onclick={reveal}>Today</button>
	{/if}
</div>

<style>
	.day {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin: 0.75rem 0;
	}
	.today,
	.date {
		min-height: 40px;
		box-sizing: border-box;
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		font: inherit;
		max-width: 100%;
	}
	.today {
		cursor: pointer;
		color: var(--accent);
	}
	.today:focus-visible,
	.date:focus-visible {
		outline: 2px solid var(--accent-2);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.today,
		.date {
			min-height: 44px;
		}
	}
</style>
