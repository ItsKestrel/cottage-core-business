<script lang="ts">
	import { onMount } from 'svelte';
	import { formatMoney, parseMoney } from '../../lib/money';

	let {
		totalCents,
		currency,
		posting,
		ondone,
		onclose
	}: {
		totalCents: number;
		currency: string;
		posting: boolean;
		/** Received cents, or null when skipped or left blank. */
		ondone: (receivedCents: number | null) => void;
		onclose: () => void;
	} = $props();

	const money = (c: number) => formatMoney(c, currency, 'en-US');
	let received = $state('');
	let input = $state<HTMLInputElement>();
	onMount(() => input?.focus());

	/** null: blank; NaN: not money. */
	const cents = $derived.by(() => {
		try {
			return parseMoney(received);
		} catch {
			return NaN;
		}
	});
	const problem = $derived(
		cents === null
			? null
			: Number.isNaN(cents)
				? 'Enter an amount like 20 or 20.00'
				: cents < totalCents
					? 'That is less than the total'
					: null
	);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && !posting && onclose()}
	onkeydown={(e) => e.key === 'Escape' && !posting && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="cash-h">
		<h2 id="cash-h">Cash</h2>
		<p class="due">Total <strong>{money(totalCents)}</strong></p>
		<form
			onsubmit={(e) => {
				e.preventDefault();
				if (!problem && !posting) ondone(cents);
			}}
		>
			<label>
				Amount received <small>(optional)</small>
				<input bind:this={input} bind:value={received} inputmode="decimal" autocomplete="off" />
			</label>
			{#if problem}
				<p role="alert">{problem}</p>
			{:else if cents !== null}
				<p class="change">Change {money(cents - totalCents)}</p>
			{/if}
			<div class="acts">
				<button type="submit" disabled={posting || !!problem}>Done</button>
				<button type="button" class="plain" disabled={posting} onclick={() => ondone(null)}>
					Skip
				</button>
				<button type="button" class="plain" disabled={posting} onclick={onclose}>Cancel</button>
			</div>
		</form>
	</div>
</div>

<style>
	.due {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}
	input {
		width: 100%;
		font-size: 1.3rem;
	}
	.change {
		margin: 0;
		font-size: 1.6rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
</style>
