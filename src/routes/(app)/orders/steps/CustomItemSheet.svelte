<script lang="ts">
	import { onMount } from 'svelte';
	import { parseMoney } from '../../../../lib/money';
	import { lineKey, type DraftLine } from '../draft';

	let {
		recipes,
		taxOn,
		onadd,
		onclose
	}: {
		recipes: { id: string; name: string }[];
		taxOn: boolean;
		onadd: (line: DraftLine) => void;
		onclose: () => void;
	} = $props();

	let what = $state('');
	let qty = $state('1');
	let price = $state('');
	let recipeId = $state('');
	let roughCost = $state('');
	// Taxable when the business charges tax; read once, as the selling screen's Other does.
	let taxable = $state(false);
	let message = $state<string | null>(null);
	let input = $state<HTMLInputElement>();
	onMount(() => {
		taxable = taxOn;
		input?.focus();
	});

	function add(e: SubmitEvent) {
		e.preventDefault();
		const name = what.trim();
		const n = Number(qty);
		let cents: number | null = null;
		let priceOk = true;
		try {
			cents = parseMoney(price);
		} catch {
			priceOk = false;
		}
		let roughOk = true;
		try {
			parseMoney(roughCost);
		} catch {
			roughOk = false;
		}
		if (!name) message = 'Say what it is';
		else if (!Number.isInteger(n) || n < 1 || n > 9999) message = 'How many: a whole number';
		else if (!priceOk) message = 'Enter a price like 5.00';
		else if (!recipeId && !roughOk) message = 'Enter a rough cost like 9.00, or leave it blank';
		else {
			onadd({
				key: lineKey(),
				id: '',
				kind: 'custom',
				productId: '',
				name,
				qty: n,
				price: cents === null ? '' : price.trim(),
				menuCents: null,
				storedCents: null,
				recipeId,
				roughCost: recipeId ? '' : roughCost.trim(),
				taxable
			});
		}
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	onkeydown={(e) => e.key === 'Escape' && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="custom-h">
		<h2 id="custom-h">Custom item</h2>
		<form onsubmit={add}>
			<label>
				<span class="lbl">What is it</span>
				<input bind:this={input} bind:value={what} maxlength="120" autocomplete="off" />
			</label>
			<div class="two">
				<label>
					<span class="lbl">How many</span>
					<input bind:value={qty} inputmode="numeric" autocomplete="off" />
				</label>
				<label>
					<span class="lbl">Price each</span>
					<input bind:value={price} inputmode="decimal" placeholder="0.00" autocomplete="off" />
				</label>
			</div>
			<label>
				<span class="lbl">Made from a recipe? (optional)</span>
				<select bind:value={recipeId}>
					<option value="">No recipe</option>
					{#each recipes as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
				</select>
				<span class="dim">Then it counts toward that recipe's batches on the Kitchen tab</span>
			</label>
			{#if !recipeId}
				<label>
					<span class="lbl">Rough cost each (optional)</span>
					<input bind:value={roughCost} inputmode="decimal" placeholder="0.00" autocomplete="off" />
					<span class="dim">About what one costs to make, for the profit estimate</span>
				</label>
			{/if}
			{#if message}<p role="alert">{message}</p>{/if}
			<div class="acts">
				<label class="check">
					<input type="checkbox" bind:checked={taxable} />
					Taxable
				</label>
				<span class="grow"></span>
				<button type="button" class="btn alt" onclick={onclose}>Cancel</button>
				<button type="submit" class="btn">Add</button>
			</div>
		</form>
	</div>
</div>

<style>
	label input:not([type='checkbox']),
	select {
		display: block;
		width: 100%;
		margin-top: 0;
	}
	.two {
		display: flex;
		gap: 0.75rem;
	}
	.two label {
		flex: 1;
		min-width: 0;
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
