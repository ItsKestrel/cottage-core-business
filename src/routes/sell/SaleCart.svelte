<script lang="ts" module>
	export type CartRow = {
		key: string;
		text: string;
		amountText: string;
		/** The list price, struck through, when the line has its own discount. */
		listText?: string;
	};
	export type PayButton = { id: string; label: string; isCash: boolean };
</script>

<script lang="ts">
	import { swipeOutcome } from './swipe';

	let {
		rows,
		itemCount,
		totalText,
		taxText,
		paymentTypes,
		posting,
		samples,
		saleDiscount,
		onpay,
		ongive,
		ondiscount,
		online,
		onremove,
		removedText,
		onundo
	}: {
		rows: CartRow[];
		itemCount: number;
		totalText: string;
		/** `Tax $x` or `Includes $x tax`; null when tax is off. */
		taxText: string | null;
		paymentTypes: PayButton[];
		posting: boolean;
		/** Samples mode: no money, and one Give away button instead of the payment types. */
		samples: boolean;
		/** The whole-sale discount as a row: `Discount 10%` and `-$0.80`. */
		saleDiscount: { text: string; amountText: string } | null;
		onpay: (p: PayButton) => void;
		ongive: () => void;
		ondiscount: () => void;
		online: (key: string) => void;
		/** A line swiped away. */
		onremove: (key: string) => void;
		/** `Removed 1 Brownie` while its Undo lasts, or null. */
		removedText: string | null;
		onundo: () => void;
	} = $props();

	/** Phones only: the bottom bar shows the lines and every payment type when open. */
	let open = $state(false);
	const empty = $derived(rows.length === 0);

	// ---- swiping a line left or right removes it; the line sheet's Remove stays the accessible path ----
	type Swipe = { key: string; pointer: number; x0: number; y0: number; dx: number; on: boolean };
	let swipe = $state<Swipe | null>(null);
	const dragging = $derived(swipe?.on ?? false);
	/** A drag ends with a click on the same line: that click must not open the sheet. */
	let skipClick = false;

	function down(e: PointerEvent, key: string) {
		// A sale being saved is already snapshotted: a swipe now would be sold and still undoable.
		if (posting || !e.isPrimary || e.button !== 0) return;
		swipe = { key, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, on: false };
	}
	function move(e: PointerEvent) {
		if (!swipe || e.pointerId !== swipe.pointer) return;
		const dx = e.clientX - swipe.x0;
		const dy = e.clientY - swipe.y0;
		if (!swipe.on) {
			const el = e.currentTarget as HTMLElement;
			if (swipeOutcome(dx, dy, el.offsetWidth) === 'none') {
				// A scroll: this gesture is not a swipe.
				if (Math.abs(dy) >= 10) swipe = null;
				return;
			}
			swipe.on = true;
			el.setPointerCapture(e.pointerId);
		}
		swipe.dx = dx;
	}
	function up(e: PointerEvent) {
		if (!swipe || e.pointerId !== swipe.pointer) return;
		const s = swipe;
		swipe = null;
		if (!s.on) return;
		// The click follows in this same task; after it, taps work again.
		skipClick = true;
		setTimeout(() => (skipClick = false));
		const el = e.currentTarget as HTMLElement;
		if (swipeOutcome(e.clientX - s.x0, e.clientY - s.y0, el.offsetWidth) === 'remove')
			onremove(s.key);
	}
	function cancel(e: PointerEvent) {
		if (swipe && e.pointerId === swipe.pointer) swipe = null;
	}
	function tap(key: string) {
		if (skipClick) {
			skipClick = false;
			return;
		}
		online(key);
	}
</script>

<section class="cart" class:open aria-label={samples ? 'Samples' : 'This sale'}>
	<h2>{samples ? 'Samples' : 'This sale'}</h2>
	<button type="button" class="bar" aria-expanded={open} onclick={() => (open = !open)}>
		{itemCount}
		{itemCount === 1 ? 'item' : 'items'}
		{#if !samples}<span>{totalText}</span>{/if}
	</button>
	<div class="lines">
		{#if empty}
			<p class="dim">Tap an item to {samples ? 'give away' : 'start a sale'}</p>
		{:else}
			<ul>
				{#each rows as r (r.key)}
					{@const sliding = swipe?.on && swipe.key === r.key}
					<li class="swipe">
						{#if sliding}<span class="under" class:right={(swipe?.dx ?? 0) > 0} aria-hidden="true">
								Remove
							</span>{/if}
						<button
							type="button"
							class="ln"
							class:sliding
							style:transform={sliding ? `translateX(${swipe?.dx ?? 0}px)` : undefined}
							onpointerdown={(e) => down(e, r.key)}
							onpointermove={move}
							onpointerup={up}
							onpointercancel={cancel}
							onclick={() => tap(r.key)}
						>
							<span>{r.text}</span>
							{#if !samples}
								<span class="amt">
									{#if r.listText}<s>{r.listText}</s>{/if}
									{r.amountText}
								</span>
							{/if}
						</button>
					</li>
				{/each}
				{#if saleDiscount && !samples}
					<li>
						<button type="button" class="ln disc" onclick={ondiscount}>
							<span>Discount {saleDiscount.text}</span><span>{saleDiscount.amountText}</span>
						</button>
					</li>
				{/if}
			</ul>
			<p class="dim">Tap a line to change the number or remove it</p>
		{/if}
	</div>
	<div class="grow"></div>
	<div class="undo-slot" role="status">
		{#if removedText}
			<div class="undo">
				<span>{removedText}</span>
				<button type="button" onclick={onundo}>Undo</button>
			</div>
		{/if}
	</div>
	{#if samples}
		<div class="pay">
			<button
				type="button"
				class="pb give"
				disabled={posting || empty || dragging}
				onclick={ongive}
			>
				Give away
			</button>
		</div>
		<p class="dim hint">Samples come out of stock and show no money</p>
	{:else}
		<div class="tot"><span>Total</span><span>{totalText}</span></div>
		{#if taxText}<p class="tax dim">{taxText}</p>{/if}
		<button type="button" class="disc-btn" disabled={empty} onclick={ondiscount}>Discount</button>
		<div class="pay">
			{#each paymentTypes as p, i (p.id)}
				<button
					type="button"
					class="pb"
					class:alt={i >= 2}
					class:extra={i >= 2}
					disabled={posting || empty || dragging}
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
	/* The line is the face; a drag either way slides it off the red Remove underneath. */
	.swipe {
		position: relative;
		overflow: hidden;
	}
	.swipe .ln {
		position: relative;
		touch-action: pan-y;
		background: var(--surface-alt);
		transition: transform 0.2s ease-out;
	}
	.swipe .ln.sliding {
		transition: none;
	}
	.under {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		padding-right: 0.75rem;
		background: var(--danger);
		color: var(--bg);
		font-weight: 700;
	}
	.under.right {
		justify-content: flex-start;
		padding-right: 0;
		padding-left: 0.75rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.swipe .ln {
			transition: none;
		}
	}
	.undo {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 0.5rem 0 0.25rem;
		padding: 0 0.25rem 0 0.75rem;
		border-radius: 8px;
		background: var(--text);
		color: var(--bg);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.undo button {
		flex-shrink: 0;
		min-height: 44px;
		background: transparent;
		color: inherit;
		font-weight: 700;
		text-transform: uppercase;
	}
	.amt s {
		color: var(--text-dim);
		margin-right: 0.35rem;
	}
	.ln.disc {
		color: var(--accent);
	}
	.disc-btn {
		width: 100%;
		margin-bottom: 0.4rem;
		background: transparent;
		color: var(--accent);
		border: 1px dashed var(--border);
	}
	.disc-btn:disabled {
		opacity: 0.5;
	}
	.pb.give {
		grid-column: 1 / -1;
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
		min-height: 64px;
		padding: 0.7rem 0.25rem;
		font-size: 1.15rem;
		font-weight: 700;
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
		.pb {
			min-height: 56px;
		}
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
		.cart:not(.open) .extra,
		.cart:not(.open) .disc-btn {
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
