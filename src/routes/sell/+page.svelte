<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import { formatMoney } from '../../lib/money';
	import { discountText, type DiscountValue } from '../../lib/discount-text';
	import { priceSale, type MathLine } from '../../lib/sale-math';
	import DiscountSheet from './DiscountSheet.svelte';
	import { sellMode } from './mode.svelte';
	import CashSheet from './CashSheet.svelte';
	import OtherSheet from './OtherSheet.svelte';
	import SaleCart, { type CartRow, type PayButton } from './SaleCart.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Line =
		| {
				key: string;
				kind: 'product';
				productId: string;
				name: string;
				priceCents: number;
				taxable: boolean;
				qty: number;
				discount: DiscountValue | null;
		  }
		| {
				key: string;
				kind: 'other';
				description: string;
				amountCents: number;
				taxable: boolean;
				discount: DiscountValue | null;
		  };

	const money = (c: number) => formatMoney(Math.round(c), data.currency, 'en-US');

	/** crypto.randomUUID needs a secure context; a phone on the LAN over http may not have one. */
	function newId(): string {
		if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
		const b = crypto.getRandomValues(new Uint8Array(16));
		b[6] = (b[6] & 0x0f) | 0x40;
		b[8] = (b[8] & 0x3f) | 0x80;
		const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
	}

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	let lines = $state<Line[]>([]);
	let lineSeq = 0;

	const mathLines = $derived(
		lines.map((l): MathLine =>
			l.kind === 'product'
				? { qty: l.qty, listPriceCents: l.priceCents, taxable: l.taxable, discount: l.discount }
				: { qty: 1, listPriceCents: l.amountCents, taxable: l.taxable, discount: l.discount }
		)
	);
	/** Off the whole sale: a saved discount or a typed one. */
	let saleDiscount = $state<DiscountValue | null>(null);
	$effect(() => {
		if (lines.length === 0) saleDiscount = null;
	});
	const priced = $derived(priceSale(mathLines, saleDiscount, data.tax));
	const samples = $derived(sellMode.samples);
	// Leaving the screen leaves Samples mode, so it is never still on at the next sale.
	$effect(() => () => (sellMode.samples = false));
	const itemCount = $derived(lines.reduce((s, l) => s + (l.kind === 'product' ? l.qty : 1), 0));
	const inCart = $derived(
		new Map(lines.flatMap((l) => (l.kind === 'product' ? [[l.productId, l.qty] as const] : [])))
	);
	const rows = $derived<CartRow[]>(
		lines.map((l, i) => {
			const p = priced.lines[i];
			// The sale discount has its own row, so a line shows only what its own discount did.
			const own = (p?.discountCents ?? 0) - (p?.saleShareCents ?? 0);
			return {
				key: l.key,
				text: l.kind === 'product' ? `${l.qty} × ${l.name}` : `1 × ${l.description}`,
				amountText: money((p?.listTotalCents ?? 0) - own),
				listText: own > 0 ? money(p?.listTotalCents ?? 0) : undefined
			};
		})
	);
	const saleDiscountRow = $derived(
		saleDiscount
			? {
					text: discountText(saleDiscount),
					amountText: `-${money(priced.lines.reduce((s, l) => s + l.saleShareCents, 0))}`
				}
			: null
	);
	const taxText = $derived(
		data.tax.mode === 'added'
			? `Tax ${money(priced.taxCents)}`
			: data.tax.mode === 'included'
				? `Includes ${money(priced.taxCents)} tax`
				: null
	);

	function addProduct(p: (typeof data.products)[number]) {
		const at = lines.findIndex((l) => l.kind === 'product' && l.productId === p.id);
		if (at >= 0) {
			const l = lines[at];
			if (l.kind === 'product') l.qty += 1;
			return;
		}
		lines.push({
			key: `l${++lineSeq}`,
			kind: 'product',
			productId: p.id,
			name: p.name,
			priceCents: p.priceCents,
			taxable: p.taxable,
			qty: 1,
			discount: null
		});
	}

	// ---- line sheet ----
	let lineKey = $state<string | null>(null);
	const openLine = $derived(lines.find((l) => l.key === lineKey) ?? null);
	function removeLine(key: string) {
		lines = lines.filter((l) => l.key !== key);
		lineKey = null;
	}

	// ---- discounts: one sheet for the sale, one for the open line ----
	let discountFor = $state<'sale' | 'line' | null>(null);
	function applyDiscount(d: DiscountValue | null) {
		if (discountFor === 'sale') saleDiscount = d;
		else if (openLine) openLine.discount = d;
		discountFor = null;
	}

	// ---- Other ----
	let otherOpen = $state(false);

	// ---- paying ----
	/** Kept from the first try until the post succeeds, so a retry can't record the sale twice. */
	let saleId: string | null = null;
	let posting = $state(false);
	let cashFor = $state<PayButton | null>(null);
	let body: Record<string, unknown> | null = null;
	/** What each line held when the sale went: taps made while it posts stay in the cart. */
	let sent = new Map<string, number>();
	let sellForm = $state<HTMLFormElement>();

	function pay(p: PayButton) {
		if (posting || lines.length === 0) return;
		if (p.isCash) cashFor = p;
		else send(p, null);
	}

	// ---- Samples: a giveaway is its own post, with its own id ----
	let giveId: string | null = null;
	let giveBody: Record<string, unknown> | null = null;
	let giveForm = $state<HTMLFormElement>();

	function give() {
		if (posting || lines.length === 0) return;
		const products = lines.filter((l) => l.kind === 'product');
		if (products.length < lines.length)
			show({ text: 'Other amounts are not given away - they were left out', tone: 'warning' });
		if (products.length === 0) return;
		giveId ??= newId();
		sent = new Map(lines.map((l) => [l.key, l.kind === 'product' ? l.qty : 1]));
		giveBody = {
			id: giveId,
			eventId: data.event?.id ?? null,
			lines: products.map((l) => ({ productId: l.productId, qty: l.qty }))
		};
		giveForm?.requestSubmit();
	}

	const submitGive: SubmitFunction = ({ formData, cancel }) => {
		if (!giveBody || posting) return cancel();
		formData.set('giveaway', JSON.stringify(giveBody));
		posting = true;
		const what = lines
			.filter((l) => l.kind === 'product')
			.map((l) => `${l.qty} ${l.name}`)
			.join(', ');
		return async ({ result, update }) => {
			try {
				if (result.type === 'success') {
					lines = lines.flatMap((l) => {
						const q = sent.get(l.key);
						if (q === undefined || l.kind !== 'product') return [l];
						return l.qty > q ? [{ ...l, qty: l.qty - q }] : [];
					});
					giveId = null;
					const ids = Array.isArray(result.data?.ids) ? (result.data.ids as string[]) : [];
					show({ text: `Gave away ${what}`, giveIds: ids.length ? ids : undefined, tone: 'info' });
					await update({ reset: false });
				} else if (result.type === 'failure') {
					show({
						text: String(result.data?.sellMessage ?? 'Not saved - try again'),
						tone: 'warning'
					});
				} else if (result.type === 'error') {
					show({ text: 'Not saved - check the connection and try again', tone: 'warning' });
				} else await update();
			} finally {
				posting = false;
				giveBody = null;
			}
		};
	};

	function send(p: PayButton, cashReceivedCents: number | null) {
		saleId ??= newId();
		sent = new Map(lines.map((l) => [l.key, l.kind === 'product' ? l.qty : 1]));
		body = {
			id: saleId,
			eventId: data.event?.id ?? null,
			paymentTypeId: p.id,
			cashReceivedCents,
			saleDiscount,
			lines: lines.map((l) =>
				l.kind === 'product'
					? { kind: 'product', productId: l.productId, qty: l.qty, discount: l.discount }
					: {
							kind: 'other',
							description: l.description,
							amountCents: l.amountCents,
							taxable: l.taxable,
							discount: l.discount
						}
			)
		};
		sellForm?.requestSubmit();
	}

	const submitSale: SubmitFunction = ({ formData, cancel }) => {
		if (!body || posting) return cancel();
		formData.set('sale', JSON.stringify(body));
		posting = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'success' && result.data?.sale) {
					const s = result.data.sale as {
						id: string;
						totalText: string;
						paymentLabel: string;
						summary: string;
					};
					lines = lines.flatMap((l) => {
						const q = sent.get(l.key);
						if (q === undefined) return [l];
						return l.kind === 'product' && l.qty > q ? [{ ...l, qty: l.qty - q }] : [];
					});
					saleId = null;
					saleDiscount = null;
					cashFor = null;
					show({
						text: `Sold ${s.summary} · ${s.totalText} · ${s.paymentLabel}`,
						saleId: s.id,
						tone: 'info'
					});
					await update({ reset: false });
				} else if (result.type === 'failure') {
					cashFor = null;
					show({
						text: String(result.data?.sellMessage ?? 'Not saved - try again'),
						tone: 'warning'
					});
				} else if (result.type === 'error') {
					// Keep the cart and its id: tapping pay again retries the same sale.
					cashFor = null;
					show({ text: 'Not saved - check the connection and try again', tone: 'warning' });
				} else await update();
			} finally {
				posting = false;
				body = null;
			}
		};
	};

	// ---- the toast: a sale or a giveaway with Undo for 8 s, or a message ----
	type Notice = { text: string; saleId?: string; giveIds?: string[]; tone: 'info' | 'warning' };
	let notice = $state<(Notice & { n: number }) | null>(null);
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	let noticeSeq = 0;
	function show(n: Notice) {
		clearTimeout(noticeTimer);
		const id = ++noticeSeq;
		notice = { ...n, n: id };
		if (n.tone === 'info')
			noticeTimer = setTimeout(
				() => {
					if (notice?.n === id) notice = null;
				},
				n.saleId || n.giveIds ? 8000 : 5000
			);
	}
	$effect(() => () => clearTimeout(noticeTimer));

	let undoing = $state(false);
	const submitUndo: SubmitFunction = () => {
		undoing = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'success') {
					const gift = typeof result.data?.undoneGiveaway === 'number';
					show({ text: gift ? 'Giveaway undone' : 'Sale undone', tone: 'info' });
					await update({ reset: false });
				} else if (result.type === 'failure')
					show({ text: String(result.data?.undoMessage ?? 'Not undone'), tone: 'warning' });
				else if (result.type === 'error')
					show({ text: 'Not undone - check the connection and try again', tone: 'warning' });
				else await update();
			} finally {
				undoing = false;
			}
		};
	};

	// A note from another /sell page, such as Saved leftovers.
	$effect(() => {
		if (data.flash) show({ text: data.flash, tone: 'info' });
	});

	let sideHeight = $state(0);
	let lineSheet = $state<HTMLElement>();
	$effect(() => {
		if (openLine) void tick().then(() => lineSheet?.focus());
	});
</script>

<svelte:head><title>Selling</title></svelte:head>

<div class="screen" style:--side-h="{sideHeight}px">
	<div class="grid" class:samples data-hydrated={hydrated ? 'true' : undefined}>
		{#each data.products as p (p.id)}
			{@const n = inCart.get(p.id) ?? 0}
			{@const left =
				p.fresh > 0
					? `${p.fresh} left`
					: p.frozen > 0
						? `Sold out · ${p.frozen} frozen`
						: 'Sold out'}
			<button
				type="button"
				class="it"
				class:low={p.fresh > 0 && p.fresh <= 3}
				class:out={p.fresh <= 0}
				aria-label="{p.name}, {money(p.priceCents)}, {left}{n ? `, ${n} in this sale` : ''}"
				onclick={() => addProduct(p)}
			>
				{#if n}<span class="ct" aria-hidden="true">{n}</span>{/if}
				<b>{p.name}</b>
				<span class="pr">{money(p.priceCents)}</span>
				<span class="left">{left}</span>
			</button>
		{/each}
		{#if !samples}
			<button type="button" class="it other" onclick={() => (otherOpen = true)}>
				<b>Other</b>
				<span class="left">type an amount</span>
			</button>
		{/if}
	</div>

	<div class="side" bind:clientHeight={sideHeight}>
		<div class="notice-slot" aria-live="polite">
			{#if notice}
				<div class="notice" class:warning={notice.tone === 'warning'} role="status">
					<span class="msg">{notice.text}</span>
					{#if notice.saleId}
						<form method="post" action="?/undo" use:enhance={submitUndo}>
							<input type="hidden" name="id" value={notice.saleId} />
							<button type="submit" disabled={undoing}>Undo</button>
						</form>
					{:else if notice.giveIds}
						<form method="post" action="?/undoGiveaway" use:enhance={submitUndo}>
							{#each notice.giveIds as id (id)}<input type="hidden" name="id" value={id} />{/each}
							<button type="submit" disabled={undoing}>Undo</button>
						</form>
					{:else if notice.tone === 'warning'}
						<button type="button" onclick={() => (notice = null)}>Dismiss</button>
					{/if}
				</div>
			{/if}
		</div>
		<SaleCart
			{rows}
			{itemCount}
			totalText={money(priced.totalCents)}
			{taxText}
			paymentTypes={data.paymentTypes}
			{posting}
			{samples}
			saleDiscount={saleDiscountRow}
			onpay={pay}
			ongive={give}
			ondiscount={() => (discountFor = 'sale')}
			online={(key) => (lineKey = key)}
		/>
	</div>
</div>

<!-- The sale goes as JSON; the buttons above fill it in and submit this form. -->
<form bind:this={sellForm} method="post" action="?/sell" use:enhance={submitSale} hidden>
	<input type="hidden" name="sale" value="" />
</form>
<form bind:this={giveForm} method="post" action="?/giveaway" use:enhance={submitGive} hidden>
	<input type="hidden" name="giveaway" value="" />
</form>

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
			<h2 id="line-h">{l.kind === 'product' ? l.name : l.description}</h2>
			{#if l.kind === 'product'}
				<div class="qty">
					<button
						type="button"
						aria-label="One fewer"
						disabled={l.qty <= 1}
						onclick={() => (l.qty -= 1)}
					>
						-
					</button>
					<span aria-live="polite">{l.qty}</span>
					<button type="button" aria-label="One more" onclick={() => (l.qty += 1)}>+</button>
				</div>
			{:else}
				<p>{money(l.amountCents)}</p>
			{/if}
			{#if !samples}
				<button type="button" class="plain disc" onclick={() => (discountFor = 'line')}>
					Discount{l.discount ? ` (${discountText(l.discount)})` : ''}
				</button>
			{/if}
			<div class="acts">
				<button type="button" onclick={() => (lineKey = null)}>Done</button>
				<button type="button" class="plain" onclick={() => removeLine(l.key)}>Remove</button>
			</div>
		</div>
	</div>
{/if}

{#if discountFor === 'sale' || (discountFor === 'line' && openLine)}
	<DiscountSheet
		title={discountFor === 'sale'
			? 'Discount'
			: `Discount - ${openLine?.kind === 'product' ? openLine.name : openLine?.description}`}
		current={discountFor === 'sale' ? saleDiscount : (openLine?.discount ?? null)}
		saved={data.savedDiscounts}
		onapply={applyDiscount}
		onclose={() => (discountFor = null)}
	/>
{/if}

{#if otherOpen}
	<OtherSheet
		taxOn={data.tax.mode !== 'off'}
		onclose={() => (otherOpen = false)}
		onadd={(o) => {
			lines.push({ key: `l${++lineSeq}`, kind: 'other', discount: null, ...o });
			otherOpen = false;
		}}
	/>
{/if}

{#if cashFor}
	{@const c = cashFor}
	<CashSheet
		totalCents={priced.totalCents}
		currency={data.currency}
		{posting}
		onclose={() => (cashFor = null)}
		ondone={(received) => send(c, received)}
	/>
{/if}

<style>
	.screen {
		flex: 1;
		display: flex;
		min-height: 0;
	}
	.grid {
		flex: 1;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
		padding: 0.75rem;
		align-content: start;
		min-width: 0;
		overflow-y: auto;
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
	.pr {
		font-size: 1.1rem;
		font-weight: 700;
		color: var(--accent);
	}
	.left {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.it.low .left {
		color: var(--warn);
		font-weight: 600;
	}
	.grid.samples .it {
		border-color: var(--warn);
		box-shadow: inset 0 0 0 1px var(--warn);
	}
	.it.out {
		opacity: 0.55;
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
	.side {
		width: 15rem;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	.side > :global(.cart) {
		flex: 1;
	}
	.notice-slot {
		position: fixed;
		left: 1rem;
		right: calc(15rem + 1rem);
		bottom: 1rem;
		z-index: 30;
		display: flex;
		justify-content: center;
		pointer-events: none;
	}
	.notice {
		pointer-events: auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		width: 100%;
		max-width: 32rem;
		box-sizing: border-box;
		padding: 0.5rem 0.5rem 0.5rem 1rem;
		border-radius: 8px;
		background: var(--text);
		color: var(--bg);
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
		overflow-wrap: anywhere;
	}
	.notice.warning {
		background: var(--warn-soft);
		color: var(--text);
		border: 1px solid var(--warn);
		border-left-width: 4px;
	}
	.notice form {
		margin: 0;
	}
	.notice button {
		flex-shrink: 0;
		white-space: nowrap;
		background: transparent;
		color: inherit;
		border: 1px solid currentColor;
		font-weight: 700;
	}
	.notice:not(.warning) button {
		border-color: transparent;
		text-transform: uppercase;
	}
	.msg {
		flex: 1;
		min-width: 0;
		font-weight: 600;
	}
	.qty {
		display: flex;
		align-items: center;
		gap: 1rem;
		font-size: 1.4rem;
		font-weight: 700;
	}
	.qty button {
		min-width: 56px;
		min-height: 56px;
		font-size: 1.5rem;
	}
	@media (max-width: 639px) {
		.screen {
			display: block;
			height: 100%;
		}
		.grid {
			height: 100%;
			box-sizing: border-box;
		}
		.grid {
			grid-template-columns: 1fr 1fr;
			gap: 0.5rem;
			padding: 0.5rem 0.5rem calc(var(--side-h) + 0.5rem);
		}
		.it {
			min-height: 76px;
			padding: 0.6rem 0.25rem;
		}
		.it:not(.low, .out, .other) .left {
			display: none;
		}
		.side {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			width: auto;
			z-index: 20;
		}
		.notice-slot {
			position: static;
			padding: 0 0.5rem 0.5rem;
		}
	}
</style>
