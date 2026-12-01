<script lang="ts">
	import { formatMoney } from '../../../../lib/money';
	import { centsOf, lineCents, type Line } from './LineEditor.svelte';
	import { receiptCheck } from './lines';

	type Props = {
		lines: Line[];
		/** Tax and discounts as typed; a minus sign is a discount. */
		adjustment: string;
		/** The amount paid as typed, only ever checked against the items. */
		amount: string;
		currency: string;
		/** Server-side field errors (the adjustment). */
		fields: Record<string, string> | undefined;
	};

	let { lines, adjustment = $bindable(), amount, currency, fields }: Props = $props();

	const money = (c: number) => formatMoney(c, currency, 'en-US');

	const summary = $derived.by(() => {
		const subtotal = lines.map(lineCents).reduce((a, b) => a + b, 0);
		const adj = centsOf(adjustment, true);
		if (subtotal === 0 && adj !== 0)
			return { error: 'Add line amounts to spread tax or discounts', subtotal, adj };
		if (subtotal + adj < 0)
			return { error: "Discounts can't be more than the lines", subtotal, adj };
		return { subtotal, adj, total: subtotal + adj, error: null };
	});
	const check = $derived(
		summary.total === undefined ? null : receiptCheck(summary.total, amount, currency)
	);
	const typedAmount = $derived(amount.trim() !== '');
</script>

<section class="totals" aria-label="Totals">
	<label>
		Tax and discounts (+/-)
		<input name="adjustment" inputmode="decimal" autocomplete="off" bind:value={adjustment} />
		<small>Sales tax, coupons and store discounts. Use a minus sign for a discount.</small>
	</label>
	{#if fields?.adjustment}<p role="alert">{fields.adjustment}</p>{/if}

	<dl class="summary" aria-live="polite">
		<dt>Items</dt>
		<dd>{money(summary.subtotal)}</dd>
		<dt>Tax and discounts</dt>
		<dd>{money(summary.adj)}</dd>
		{#if summary.total !== undefined}
			<dt class="total">Total</dt>
			<dd class="total">{money(summary.total)}</dd>
		{/if}
	</dl>
	{#if summary.error}<p role="alert">{summary.error}</p>{/if}
	{#if check && typedAmount}
		{#if check.match}
			<p class="check"><span class="pill ok">Matches the receipt</span></p>
		{:else}
			<p class="check warn">{check.text}</p>
		{/if}
	{/if}
</section>

<style>
	input {
		width: 100%;
		max-width: 100%;
	}
	small {
		display: block;
		color: var(--text-dim);
	}
	[role='alert'] {
		margin: -0.5rem 0 0.75rem;
	}
	.summary {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.25rem 1rem;
		margin: 0 0 0.75rem;
		padding: 0.75rem;
		background: var(--surface-alt);
		border-radius: 6px;
	}
	.summary dt,
	.summary dd {
		margin: 0;
	}
	.summary dd {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.total {
		font-weight: 700;
	}
	.check {
		margin: 0 0 0.75rem;
	}
	.check.warn {
		padding: 0.5rem 0.75rem;
		border-radius: 6px;
		background: var(--warn-soft);
		border-left: 4px solid var(--warn);
		color: var(--text);
	}
	.pill {
		display: inline-block;
		padding: 0.1rem 0.6rem;
		border-radius: 999px;
		border: 1px solid var(--badge-3);
		color: var(--badge-3);
		font-size: 0.85rem;
		font-weight: 700;
	}
</style>
