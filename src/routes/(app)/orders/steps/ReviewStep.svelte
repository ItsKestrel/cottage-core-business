<script lang="ts">
	import { discountText } from '../../../../lib/discount-text';
	import { moneyInput } from '../../../../lib/money';
	import { dueText } from '../../../../lib/order-text';
	import type { PricedSale, TaxSetup } from '../../../../lib/sale-math';
	import { bpsToPercent } from '../../../../lib/tax-rate';
	import { draftDiscount, draftTax, lineCents, type Draft, type SavedDiscount } from '../draft';

	let {
		draft = $bindable(),
		mode,
		money,
		priced,
		tax,
		savedDiscounts,
		locked,
		onedit
	}: {
		draft: Draft;
		mode: 'new' | 'edit';
		money: (cents: number) => string;
		priced: PricedSale;
		tax: TaxSetup;
		savedDiscounts: SavedDiscount[];
		locked: boolean;
		onedit: (step: number) => void;
	} = $props();

	const valueOf = (s: SavedDiscount) =>
		s.kind === 'percent' ? bpsToPercent(s.value) : moneyInput(s.value);
	/** The label says it already when it is named "Regulars 10%". */
	const chipText = (s: SavedDiscount) => {
		const v = discountText(
			s.kind === 'percent' ? { kind: 'percent', bps: s.value } : { kind: 'amount', cents: s.value }
		);
		return s.label.includes(v) ? s.label : `${s.label} ${v}`;
	};

	/* svelte-ignore state_referenced_locally */
	const startSaved = savedDiscounts.find(
		(s) => s.kind === draft.discountKind && valueOf(s) === draft.discountValue
	);
	/* svelte-ignore state_referenced_locally */
	let choice = $state<string>(
		draft.discountKind === '' ? 'none' : startSaved ? startSaved.id : draft.discountKind
	);
	function choose(c: string) {
		choice = c;
		const s = savedDiscounts.find((x) => x.id === c);
		if (c === 'none') {
			draft.discountKind = '';
			draft.discountValue = '';
		} else if (s) {
			draft.discountKind = s.kind;
			draft.discountValue = valueOf(s);
		} else if (c === 'amount' || c === 'percent') {
			if (draft.discountKind !== c) draft.discountValue = '';
			draft.discountKind = c;
		}
	}

	const discount = $derived(draftDiscount(draft));
	const discountLabel = $derived.by(() => {
		const s = savedDiscounts.find((x) => x.id === choice);
		if (s) return chipText(s);
		return discount ? discountText(discount) : '';
	});
	const rate = $derived(draftTax(draft, tax).rateBps);
	const due = $derived(
		draft.dueDate
			? `Due ${dueText({ dueDate: draft.dueDate, dueTime: draft.dueTime, fulfilment: draft.fulfilment })}`
			: 'No due date yet'
	);
	const ratePlaceholder = $derived(
		`${mode === 'edit' ? "Use the order's rate" : 'Use Settings'} (${tax.mode === 'off' ? 'off' : `${bpsToPercent(tax.rateBps)}%`})`
	);
</script>

<div class="review">
	<section class="card summary" aria-label="Summary">
		<h2>
			<span>{draft.customerName.trim()}</span>
			{#if draft.customerPhone}<span class="dim plain">{draft.customerPhone}</span>{/if}
			<button type="button" class="edit link" onclick={() => onedit(0)}>Edit</button>
		</h2>
		{#each draft.lines as l (l.key)}
			<div class="ln">
				<span>{l.qty} × {l.name}</span>
				<span>{money(l.qty * lineCents(l))}</span>
			</div>
		{:else}
			<p class="warning">This order has no items yet</p>
		{/each}
		<div class="ln">
			<button type="button" class="link" onclick={() => onedit(1)}>Edit items</button>
		</div>
		{#if discount}
			<div class="ln">
				<span>Discount <span class="dim">· {discountLabel}</span></span>
				<span>−{money(priced.discountCents)}</span>
			</div>
		{/if}
		{#if tax.mode === 'off'}
			<div class="ln dim"><span>Tax · off in Settings</span><span>{money(0)}</span></div>
		{:else}
			<div class="ln">
				<span>
					{tax.mode === 'added'
						? `Tax ${bpsToPercent(rate)}%`
						: `Includes ${bpsToPercent(rate)}% tax`}
				</span>
				<span>{money(priced.taxCents)}</span>
			</div>
		{/if}
		<div class="ln total"><b>Total</b><b>{money(priced.totalCents)}</b></div>
		<p class="due dim">
			{due}
			<button type="button" class="link" onclick={() => onedit(2)}>Edit</button>
		</p>
	</section>

	<div class="side">
		<div role="group" aria-labelledby="disc-l">
			<span class="lbl" id="disc-l">Discount</span>
			<button
				type="button"
				class="chip"
				disabled={locked}
				aria-pressed={choice === 'none'}
				onclick={() => choose('none')}
			>
				None
			</button>
			{#each savedDiscounts as s (s.id)}
				<button
					type="button"
					class="chip"
					disabled={locked}
					aria-pressed={choice === s.id}
					onclick={() => choose(s.id)}
				>
					{chipText(s)}
				</button>
			{/each}
			<button
				type="button"
				class="chip"
				disabled={locked}
				aria-pressed={choice === 'amount'}
				onclick={() => choose('amount')}
			>
				$ off…
			</button>
			<button
				type="button"
				class="chip"
				disabled={locked}
				aria-pressed={choice === 'percent'}
				onclick={() => choose('percent')}
			>
				% off…
			</button>
			{#if choice === 'amount' || choice === 'percent'}
				<label class="off">
					<span class="lbl">{choice === 'amount' ? 'Amount off ($)' : 'Percent off (%)'}</span>
					<input
						inputmode="decimal"
						autocomplete="off"
						placeholder={choice === 'amount' ? '5.00' : '10'}
						disabled={locked}
						bind:value={draft.discountValue}
					/>
				</label>
			{/if}
		</div>
		<label>
			<span class="lbl">Tax rate for this order</span>
			<input
				inputmode="decimal"
				autocomplete="off"
				placeholder={ratePlaceholder}
				disabled={locked}
				bind:value={draft.taxRate}
			/>
		</label>
		<label>
			<span class="lbl">Notes</span>
			<textarea rows="2" bind:value={draft.notes}></textarea>
		</label>
		{#if mode === 'new'}
			<fieldset class="start">
				<legend class="lbl">Start it as</legend>
				<div class="seg">
					<label><input type="radio" value="new" bind:group={draft.status} />New</label>
					<label><input type="radio" value="confirmed" bind:group={draft.status} />Confirmed</label>
				</div>
				<p class="dim">Confirmed puts any missing ingredients on the shopping list</p>
			</fieldset>
		{/if}
	</div>
</div>

<style>
	.review {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		align-items: flex-start;
	}
	.summary {
		flex: 1 1 20rem;
	}
	.side {
		flex: 1 1 16rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.plain {
		font-weight: 400;
	}
	.link {
		min-height: 44px;
		padding: 0 0.25rem;
		background: transparent;
		color: var(--accent);
		font-weight: 400;
		text-decoration: underline;
	}
	.edit {
		margin-left: auto;
	}
	.due {
		margin: 0.25rem 0 0;
	}
	label {
		margin-bottom: 0;
	}
	input:not([type='radio']),
	textarea {
		display: block;
		width: 100%;
		margin-top: 0;
	}
	.off {
		max-width: 12rem;
		margin-top: 0.25rem;
	}
	.start {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}
	.start legend {
		padding: 0;
	}
	.start p {
		margin: 0.25rem 0 0;
	}
</style>
