<script lang="ts">
	import { onMount } from 'svelte';
	import { discountText, parseDiscountText, type DiscountValue } from '../../lib/discount-text';

	let {
		title,
		current,
		saved,
		onapply,
		onclose
	}: {
		title: string;
		current: DiscountValue | null;
		saved: { id: string; label: string; kind: 'percent' | 'amount'; value: number }[];
		/** The discount to use; null takes it off. */
		onapply: (d: DiscountValue | null) => void;
		onclose: () => void;
	} = $props();

	let text = $state('');
	let message = $state<string | null>(null);
	let input = $state<HTMLInputElement>();
	let chips = $state<HTMLElement>();
	// With saved discounts, focus the first chip: focusing the typed field would open a phone's
	// keyboard over the one-tap chips.
	onMount(() => (chips?.querySelector('button') ?? input)?.focus());

	const asValue = (s: (typeof saved)[number]): DiscountValue =>
		s.kind === 'percent' ? { kind: 'percent', bps: s.value } : { kind: 'amount', cents: s.value };
	/** The label says it already when it is named "Regulars 10%". */
	const chipText = (s: (typeof saved)[number]) => {
		const v = discountText(asValue(s));
		return s.label.includes(v) ? s.label : `${s.label} ${v}`;
	};

	function apply(e: SubmitEvent) {
		e.preventDefault();
		const d = parseDiscountText(text);
		if (!d) {
			message = 'Enter a discount like 10% or $2.00';
			return;
		}
		onapply(d);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	onkeydown={(e) => e.key === 'Escape' && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="disc-h">
		<h2 id="disc-h">{title}</h2>
		{#if saved.length}
			<div class="chips" bind:this={chips}>
				{#each saved as s (s.id)}
					<button type="button" class="chip" onclick={() => onapply(asValue(s))}>
						{chipText(s)}
					</button>
				{/each}
			</div>
		{/if}
		<form onsubmit={apply}>
			<label>
				Or type one
				<input
					bind:this={input}
					bind:value={text}
					placeholder="10% or $2.00"
					autocomplete="off"
					aria-invalid={message ? 'true' : undefined}
				/>
			</label>
			{#if message}<p role="alert">{message}</p>{/if}
			<div class="acts">
				<button type="submit">Apply</button>
				{#if current}
					<button type="button" class="plain" onclick={() => onapply(null)}>Remove discount</button>
				{/if}
				<button type="button" class="plain" onclick={onclose}>Cancel</button>
			</div>
		</form>
	</div>
</div>

<style>
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}
	.chip {
		min-height: 44px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--text);
		border: 1px solid var(--border);
	}
	label input {
		width: 100%;
	}
</style>
