<script lang="ts" module>
	export type CartRow = { key: string; text: string; amountText: string };
	export type PayButton = { id: string; label: string; isCash: boolean };
</script>

<script lang="ts">
	let {
		rows,
		itemCount,
		totalText,
		taxText,
		paymentTypes,
		posting,
		onpay,
		online
	}: {
		rows: CartRow[];
		itemCount: number;
		totalText: string;
		/** `Tax $x` or `Includes $x tax`; null when tax is off. */
		taxText: string | null;
		paymentTypes: PayButton[];
		posting: boolean;
		onpay: (p: PayButton) => void;
		online: (key: string) => void;
	} = $props();

	/** Phones only: the bottom bar shows the lines and every payment type when open. */
	let open = $state(false);
	const empty = $derived(rows.length === 0);
</script>

<section class="cart" class:open aria-label="This sale">
	<h2>This sale</h2>
	<button type="button" class="bar" aria-expanded={open} onclick={() => (open = !open)}>
		{itemCount}
		{itemCount === 1 ? 'item' : 'items'} <span>{totalText}</span>
	</button>
	<div class="lines">
		{#if empty}
			<p class="dim">Tap an item to start a sale</p>
		{:else}
			<ul>
				{#each rows as r (r.key)}
					<li>
						<button type="button" class="ln" onclick={() => online(r.key)}>
							<span>{r.text}</span><span>{r.amountText}</span>
						</button>
					</li>
				{/each}
			</ul>
			<p class="dim">Tap a line to change the number or remove it</p>
		{/if}
	</div>
	<div class="grow"></div>
	<div class="tot"><span>Total</span><span>{totalText}</span></div>
	{#if taxText}<p class="tax dim">{taxText}</p>{/if}
	<div class="pay">
		{#each paymentTypes as p, i (p.id)}
			<button
				type="button"
				class="pb"
				class:alt={i >= 2}
				class:extra={i >= 2}
				disabled={posting || empty}
				onclick={() => onpay(p)}
			>
				{p.label}
			</button>
		{/each}
	</div>
	{#if paymentTypes.length > 2 && !open}
		<button type="button" class="more" onclick={() => (open = true)}>More payment types</button>
	{/if}
	{#if paymentTypes.some((p) => p.isCash)}
		<p class="dim hint">Cash asks for the amount received and shows change (can be skipped)</p>
	{/if}
</section>

<style>
	.cart {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		padding: 0.75rem;
		background: var(--surface-alt);
		border-left: 1px solid var(--border);
	}
	h2 {
		margin: 0 0 0.25rem;
		font-size: 1rem;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		width: 100%;
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--border);
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-weight: 400;
		text-align: left;
	}
	.dim {
		margin: 0.3rem 0 0;
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.grow {
		flex: 1;
	}
	.tot {
		display: flex;
		justify-content: space-between;
		padding: 0.6rem 0 0.4rem;
		font-size: 1.4rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.tax {
		margin: -0.25rem 0 0.4rem;
		text-align: right;
	}
	.pay {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}
	.pb {
		padding: 0.7rem 0.25rem;
		border-radius: 8px;
		overflow-wrap: anywhere;
	}
	.pb.alt {
		background: var(--accent-soft);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.pb:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.bar,
	.more {
		display: none;
	}
	@media (max-width: 639px) {
		.cart {
			border-left: 0;
			border-top: 1px solid var(--border);
			padding: 0.5rem 0.75rem calc(0.5rem + env(safe-area-inset-bottom));
			max-height: 75dvh;
			overflow-y: auto;
		}
		h2,
		.grow,
		.tot,
		.hint {
			display: none;
		}
		.bar {
			display: flex;
			justify-content: space-between;
			width: 100%;
			padding: 0.1rem 0 0.4rem;
			background: transparent;
			color: var(--text);
			font-size: 1.15rem;
			font-weight: 800;
			font-variant-numeric: tabular-nums;
		}
		.cart:not(.open) .lines,
		.cart:not(.open) .extra {
			display: none;
		}
		.lines {
			margin-bottom: 0.5rem;
		}
		.more {
			display: block;
			width: 100%;
			margin-top: 0.25rem;
			background: transparent;
			color: var(--text-dim);
			font-weight: 400;
			font-size: 0.9rem;
		}
	}
</style>
