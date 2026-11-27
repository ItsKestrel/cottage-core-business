<script lang="ts">
	import { onMount } from 'svelte';
	import { parseMoney } from '../../lib/money';

	let {
		taxOn,
		onadd,
		onclose
	}: {
		taxOn: boolean;
		onadd: (line: { amountCents: number; description: string; taxable: boolean }) => void;
		onclose: () => void;
	} = $props();

	let amount = $state('');
	let note = $state('');
	// Defaults to taxable when the business charges tax; the setting can change, so read it once.
	let taxable = $state(false);
	let message = $state<string | null>(null);
	let input = $state<HTMLInputElement>();
	onMount(() => {
		taxable = taxOn;
		input?.focus();
	});

	function add(e: SubmitEvent) {
		e.preventDefault();
		let cents: number | null = null;
		try {
			cents = parseMoney(amount);
		} catch {
			cents = null;
		}
		if (cents === null || cents <= 0) {
			message = 'Enter an amount like 5 or 5.00';
			return;
		}
		onadd({ amountCents: cents, description: note.trim() || 'Other', taxable });
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	onkeydown={(e) => e.key === 'Escape' && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="other-h">
		<h2 id="other-h">Other</h2>
		<form onsubmit={add}>
			<label>
				Amount
				<input bind:this={input} bind:value={amount} inputmode="decimal" autocomplete="off" />
			</label>
			{#if message}<p role="alert">{message}</p>{/if}
			<label>
				Note <small>(optional)</small>
				<input bind:value={note} autocomplete="off" />
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={taxable} />
				Taxable
			</label>
			<div class="acts">
				<button type="submit">Add</button>
				<button type="button" class="plain" onclick={onclose}>Cancel</button>
			</div>
		</form>
	</div>
</div>

<style>
	label input:not([type='checkbox']) {
		width: 100%;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 44px;
		margin: 0;
	}
	.check input {
		width: 1.4rem;
		height: 1.4rem;
		margin: 0;
	}
</style>
