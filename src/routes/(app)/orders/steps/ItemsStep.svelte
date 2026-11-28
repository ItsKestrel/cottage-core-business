<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import type { PricedSale } from '../../../../lib/sale-math';
	import { addProduct, fallbackCents, lineCents, type Draft, type MenuProduct } from '../draft';
	import CustomItemSheet from './CustomItemSheet.svelte';

	let {
		draft = $bindable(),
		menu,
		recipes,
		money,
		priced,
		locked,
		taxOn,
		onback,
		onnext,
		saveChanges
	}: {
		draft: Draft;
		menu: MenuProduct[];
		recipes: { id: string; name: string }[];
		money: (cents: number) => string;
		priced: PricedSale;
		locked: boolean;
		taxOn: boolean;
		onback: () => void;
		onnext: () => void;
		saveChanges: Snippet;
	} = $props();

	const inOrder = $derived(
		draft.lines.reduce((m, l) => {
			if (l.kind === 'product') m.set(l.productId, (m.get(l.productId) ?? 0) + l.qty);
			return m;
		}, new Map<string, number>())
	);
	const itemCount = $derived(draft.lines.reduce((s, l) => s + l.qty, 0));
	let lineKey = $state<string | null>(null);
	const openLine = $derived(draft.lines.find((l) => l.key === lineKey) ?? null);
	let customOpen = $state(false);
	/** On a phone the lines fold into the bar until it is tapped. */
	let expanded = $state(false);

	let lineSheet = $state<HTMLElement>();
	$effect(() => {
		if (openLine) void tick().then(() => lineSheet?.focus());
	});
	const qtyOf = (text: string) => {
		const n = Number(text);
		return Number.isInteger(n) && n >= 1 ? Math.min(n, 9999) : 1;
	};

	function remove(key: string) {
		draft.lines = draft.lines.filter((l) => l.key !== key);
		lineKey = null;
	}
</script>

{#if locked}
	<p class="warning">This order was picked up. Move it back from Picked up to change its items.</p>
{/if}

<div class="items">
	<div class="menu">
		<div class="grid">
			{#each menu as p (p.id)}
				{@const n = inOrder.get(p.id) ?? 0}
				<button
					type="button"
					class="it"
					disabled={locked}
					aria-label="{p.name}, {money(p.priceCents)}{p.fresh > 0 ? `, ${p.fresh} in stock` : ''}{n
						? `, ${n} in this order`
						: ''}"
					onclick={() => addProduct(draft, p)}
				>
					{#if n}<span class="ct" aria-hidden="true">{n}</span>{/if}
					<b>{p.name}</b>
					<span class="pr">{money(p.priceCents)}</span>
					{#if p.fresh > 0}<span class="left">{p.fresh} in stock</span>{/if}
				</button>
			{/each}
			<button type="button" class="it other" disabled={locked} onclick={() => (customOpen = true)}>
				<b>+ Custom item</b>
				<span class="left">describe it, set a price</span>
			</button>
		</div>
		<p class="dim hint">
			Tap a tile to add one; tap again for more. Tap a line to type a number, change its price or
			remove it.
		</p>
	</div>

	<section class="panel" class:expanded aria-label="This order">
		<h2 class="head">This order</h2>
		<button
			type="button"
			class="bar"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			<span>
				<b>{itemCount} {itemCount === 1 ? 'item' : 'items'}</b>
				<span class="dim">· tap to {expanded ? 'hide' : 'see'}</span>
			</span>
			<b>{money(priced.totalCents)}</b>
		</button>
		<div class="lines">
			{#each draft.lines as l (l.key)}
				<button type="button" class="ln line" disabled={locked} onclick={() => (lineKey = l.key)}>
					<span>
						{l.qty} × {l.name}{#if l.kind === 'custom'}
							<span class="dim">custom</span>{/if}
					</span>
					<span>{money(l.qty * lineCents(l))}</span>
				</button>
			{:else}
				<p class="dim">Nothing yet. Tap a tile to add it.</p>
			{/each}
		</div>
		<div class="ln total"><b>Total</b><b>{money(priced.totalCents)}</b></div>
		<div class="acts">
			<button type="button" class="btn alt back" onclick={onback}>‹ Back</button>
			{@render saveChanges()}
			<button type="button" class="btn" onclick={onnext}>Next: When ›</button>
		</div>
	</section>
</div>

{#if openLine}
	{@const l = openLine}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (lineKey = null)}
		onkeydown={(e) => e.key === 'Escape' && (lineKey = null)}
	>
		<div
			class="sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="line-h"
			tabindex="-1"
			bind:this={lineSheet}
		>
			<h2 id="line-h">{l.name}</h2>
			<div class="sheet-row">
				<div>
					<label class="lbl" for="line-qty">How many</label>
					<div class="qty">
						<button
							type="button"
							class="btn alt"
							aria-label="One fewer"
							disabled={l.qty <= 1}
							onclick={() => (l.qty -= 1)}
						>
							−
						</button>
						<input
							id="line-qty"
							inputmode="numeric"
							autocomplete="off"
							value={String(l.qty)}
							oninput={(e) => (l.qty = qtyOf(e.currentTarget.value))}
						/>
						<button
							type="button"
							class="btn alt"
							aria-label="One more"
							onclick={() => (l.qty = Math.min(9999, l.qty + 1))}
						>
							+
						</button>
					</div>
				</div>
				<div>
					<label class="lbl" for="line-price">Price each</label>
					<input
						id="line-price"
						inputmode="decimal"
						autocomplete="off"
						placeholder={fallbackCents(l) === null ? '' : money(fallbackCents(l)!)}
						bind:value={l.price}
					/>
					{#if l.kind === 'product' && l.menuCents !== null}
						<p class="dim menu-price">Menu price {money(l.menuCents)}</p>
					{/if}
				</div>
			</div>
			<div class="ln"><span>Line total</span><b>{money(l.qty * lineCents(l))}</b></div>
			<div class="acts">
				<button type="button" class="btn warn" onclick={() => remove(l.key)}>Remove</button>
				<span class="grow"></span>
				<button type="button" class="btn" onclick={() => (lineKey = null)}>Done</button>
			</div>
		</div>
	</div>
{/if}

{#if customOpen}
	<CustomItemSheet
		{recipes}
		{taxOn}
		onclose={() => (customOpen = false)}
		onadd={(l) => {
			draft.lines.push(l);
			customOpen = false;
		}}
	/>
{/if}

<style>
	.items {
		display: flex;
		gap: 1rem;
		align-items: flex-start;
	}
	.menu {
		flex: 1;
		min-width: 0;
	}
	/* The selling screen's tiles. */
	.grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
		padding-top: 6px;
		align-content: start;
	}
	.it {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.15rem;
		min-height: 88px;
		padding: 0.75rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--accent-soft);
		color: var(--text);
		font-weight: 400;
		text-align: center;
		overflow-wrap: anywhere;
	}
	.it b {
		font-size: 1rem;
	}
	.it:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.pr {
		font-size: 1.1rem;
		font-weight: 700;
		color: var(--accent);
	}
	.left {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.it.other {
		background: var(--bg);
		border-style: dashed;
	}
	.ct {
		position: absolute;
		top: -6px;
		right: -6px;
		min-width: 24px;
		height: 24px;
		padding: 0 4px;
		box-sizing: border-box;
		border-radius: 12px;
		background: var(--accent);
		color: var(--accent-text);
		font-size: 0.8rem;
		font-weight: 700;
		line-height: 24px;
	}
	.hint {
		margin: 0.75rem 0 0;
	}
	.panel {
		width: 18rem;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--surface-alt);
		box-sizing: border-box;
		position: sticky;
		top: 1rem;
	}
	.head {
		margin: 0;
		font-size: 1rem;
	}
	.bar {
		display: none;
	}
	.line {
		width: 100%;
		min-height: 44px;
		background: transparent;
		color: var(--text);
		font-weight: 400;
		text-align: left;
		border-radius: 0;
		padding: 0.3rem 0;
	}
	.line:hover:not(:disabled) {
		background: var(--accent-soft);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.acts .btn {
		flex: 1 1 auto;
	}
	.acts .back {
		flex: 0 0 auto;
	}
	.sheet-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.25rem;
		margin-bottom: 0.5rem;
	}
	.qty {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.qty .btn {
		min-width: 52px;
		min-height: 52px;
		font-size: 1.4rem;
		padding: 0;
	}
	.qty input {
		width: 4.5rem;
		min-height: 52px;
		text-align: center;
		font-size: 1.2rem;
		font-weight: 700;
	}
	#line-price {
		width: 8rem;
		min-height: 52px;
	}
	.menu-price {
		margin: 0.25rem 0 0;
	}
	@media (max-width: 639px) {
		.items {
			display: block;
		}
		.grid {
			grid-template-columns: 1fr 1fr;
			gap: 0.5rem;
		}
		.it {
			min-height: 76px;
			padding: 0.6rem 0.25rem;
		}
		/* The order is a bar above the tabs; tapping it shows the lines. */
		.panel {
			position: sticky;
			top: auto;
			bottom: calc(56px + env(safe-area-inset-bottom));
			width: auto;
			margin-top: 0.75rem;
			z-index: 10;
			box-shadow: 0 -4px 14px rgb(0 0 0 / 0.12);
		}
		.head,
		.total {
			display: none;
		}
		.bar {
			display: flex;
			justify-content: space-between;
			align-items: center;
			gap: 0.5rem;
			width: 100%;
			min-height: 44px;
			padding: 0;
			background: transparent;
			color: var(--text);
			font-weight: 400;
			text-align: left;
		}
		.panel:not(.expanded) .lines {
			display: none;
		}
		.lines {
			max-height: 40vh;
			overflow-y: auto;
		}
	}
</style>
