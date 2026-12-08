<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { freeStock, tileText } from '../../lib/held-stock';
	import { formatMoney } from '../../lib/money';
	import { newId } from '../../lib/new-id';
	import { pendingTaken } from '../../lib/offline/estimate';
	import type { QueueEntry } from '../../lib/offline/queue';
	import { dropPending, enqueue, onSynced, seller } from '../../lib/offline/seller.svelte';
	import type { SyncOp } from '../../lib/sync-ops';
	import { discountText, type DiscountValue } from '../../lib/discount-text';
	import { priceSale, type MathLine } from '../../lib/sale-math';
	import DiscountSheet from './DiscountSheet.svelte';
	import { landed, shownEntries } from './estimate.svelte';
	import { currentEvent, loadPick } from './event.svelte';
	import { sellFlash } from './flash.svelte';
	import { sellMode } from './mode.svelte';
	import CashSheet from './CashSheet.svelte';
	import OtherSheet from './OtherSheet.svelte';
	import TillSheet from './TillSheet.svelte';
	import { todayYmd } from '../../lib/dates';
	import {
		deviceTillKey,
		rememberedTills,
		shouldAskStart,
		tillStarted
	} from '../../lib/offline/till';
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

	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		loadPick();
		// The root layout starts syncing, on every page.
		// Served from the service worker's cache, this brings in the newest cached data.
		void invalidate('app:sell');
		const off = onSynced(() => void invalidate('app:sell'));
		return () => void off();
	});

	// ---- the device queue: stock and the count are estimates until the server has the ops ----
	/** Ids Undo took off the queue before they were sent: they never happened. */
	const dropped = new Set<string>();
	let lastEntries: QueueEntry[] = [];
	$effect.pre(() => {
		const now = seller.entries;
		const ids = new Set(now.map((e) => e.id));
		const gone = lastEntries.filter(
			(e) => e.state === 'pending' && !ids.has(e.id) && !dropped.has(e.id)
		);
		lastEntries = now;
		if (gone.length) untrack(() => landed.entries.push(...gone));
	});
	// Fresh data shows everything that had landed.
	$effect(() => {
		void data;
		untrack(() => (landed.entries = []));
	});
	const taken = $derived(pendingTaken(shownEntries()));
	const waiting = $derived(seller.entries.filter((e) => e.state === 'pending').length);
	// The event and tax come from this device's pick; cached data from another day has none.
	const ev = $derived(currentEvent(data, shownEntries()));
	const event = $derived(ev.event);
	const tax = $derived(event?.tax ?? data.defaultTax);

	// ---- the event's menu: the grid opens on it, with All products a tap away ----
	const byId = $derived(new Map(data.products.map((p) => [p.id, p])));
	/** The menu's products that are on sale here, in its order. Cached data may predate `menu`. */
	const menuIds = $derived((event?.menu ?? []).filter((id) => byId.has(id)));
	const onMenu = $derived(new Set(menuIds));
	let showAll = $state(false);
	const shown = $derived(
		menuIds.length > 0 && !showAll ? menuIds.map((id) => byId.get(id)!) : data.products
	);
	// Another event opens on its own menu. Keyed on the id, so fresh data mid-sale keeps the switch.
	const eventId = $derived(event?.id ?? null);
	$effect(() => {
		void eventId;
		untrack(() => (showAll = false));
	});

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
	const priced = $derived(priceSale(mathLines, saleDiscount, tax));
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
		tax.mode === 'added'
			? `Tax ${money(priced.taxCents)}`
			: tax.mode === 'included'
				? `Includes ${money(priced.taxCents)} tax`
				: null
	);

	function addProduct(p: (typeof data.products)[number]) {
		clearRemoved();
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

	// ---- a swiped-away line, with Undo for 5 s or until the next cart change ----
	/** `saleDiscount` is kept when the removal emptied the cart, which clears the sale's discount. */
	let lastRemoved = $state<{
		line: Line;
		index: number;
		saleDiscount: DiscountValue | null;
	} | null>(null);
	let removedTimer: ReturnType<typeof setTimeout> | undefined;
	function clearRemoved() {
		clearTimeout(removedTimer);
		lastRemoved = null;
	}
	function swipeRemove(key: string) {
		const index = lines.findIndex((l) => l.key === key);
		if (index < 0) return;
		clearTimeout(removedTimer);
		lastRemoved = {
			line: lines[index],
			index,
			saleDiscount: lines.length === 1 ? saleDiscount : null
		};
		lines.splice(index, 1);
		removedTimer = setTimeout(() => (lastRemoved = null), 5000);
	}
	function undoRemove() {
		if (!lastRemoved) return;
		const { line, index, saleDiscount: d } = lastRemoved;
		clearRemoved();
		const wasEmpty = lines.length === 0;
		lines.splice(Math.min(index, lines.length), 0, line);
		if (wasEmpty && d) saleDiscount = d;
	}
	$effect(() => () => clearTimeout(removedTimer));

	// ---- discounts: one sheet for the sale, one for the open line ----
	let discountFor = $state<'sale' | 'line' | null>(null);
	function applyDiscount(d: DiscountValue | null) {
		clearRemoved();
		if (discountFor === 'sale') saleDiscount = d;
		else if (openLine) openLine.discount = d;
		discountFor = null;
	}

	// ---- Other ----
	let otherOpen = $state(false);

	// ---- paying: saved on this device first, then synced; never waits on the network ----
	/** Kept from the first try until it is saved, so a retry can't record the sale twice. */
	let saleId: string | null = null;
	let saving = $state(false);
	let cashFor = $state<PayButton | null>(null);

	function pay(p: PayButton) {
		if (saving || lines.length === 0) return;
		clearRemoved();
		if (p.isCash) cashFor = p;
		else void send(p, null);
	}

	/** The sale's lines as the toast reads them: "2 Cookie, 1 Brownie". */
	const summaryOf = (ls: Line[]) =>
		ls.map((l) => (l.kind === 'product' ? `${l.qty} ${l.name}` : `1 ${l.description}`)).join(', ');

	async function send(p: PayButton, cashReceivedCents: number | null) {
		if (saving || lines.length === 0) return;
		const id = (saleId ??= newId());
		const op: SyncOp = {
			kind: 'sale',
			id,
			occurredAt: Date.now(),
			eventId: event?.id ?? null,
			paymentTypeId: p.id,
			cashReceivedCents,
			saleDiscount,
			tax,
			lines: lines.map((l) =>
				l.kind === 'product'
					? {
							kind: 'product',
							productId: l.productId,
							qty: l.qty,
							listPriceCents: l.priceCents,
							taxable: l.taxable,
							discount: l.discount
						}
					: {
							kind: 'other',
							description: l.description,
							amountCents: l.amountCents,
							taxable: l.taxable,
							discount: l.discount
						}
			)
		};
		const text = `Sold ${summaryOf(lines)} · ${money(priced.totalCents)} · ${p.label}`;
		saving = true;
		try {
			await enqueue($state.snapshot(op) as SyncOp);
		} catch {
			// Storage refused: the cart and its id stay, so paying again retries the same sale.
			cashFor = null;
			show({ text: 'Not saved on this device - try again', tone: 'warning' });
			return;
		} finally {
			saving = false;
		}
		clearRemoved();
		lines = [];
		saleId = null;
		saleDiscount = null;
		cashFor = null;
		// Each new sale starts on the menu, so no one is left on All by mistake.
		showAll = false;
		show({ text, saleId: id, tone: 'info' });
	}

	// ---- Samples: a giveaway is its own op, with its own id ----
	let giveId: string | null = null;

	async function give() {
		if (saving || lines.length === 0) return;
		clearRemoved();
		const products = lines.filter((l) => l.kind === 'product');
		if (products.length < lines.length)
			show({ text: 'Other amounts are not given away - they were left out', tone: 'warning' });
		if (products.length === 0) return;
		const id = (giveId ??= newId());
		const op: SyncOp = {
			kind: 'giveaway',
			id,
			occurredAt: Date.now(),
			eventId: event?.id ?? null,
			lines: products.map((l) => ({ productId: l.productId, qty: l.qty }))
		};
		const what = summaryOf(products);
		saving = true;
		try {
			await enqueue($state.snapshot(op) as SyncOp);
		} catch {
			show({ text: 'Not saved on this device - try again', tone: 'warning' });
			return;
		} finally {
			saving = false;
		}
		// Other amounts were never given away: they stay in the cart.
		lines = lines.filter((l) => l.kind !== 'product');
		giveId = null;
		show({ text: `Gave away ${what}`, giveawayId: id, tone: 'info' });
	}

	// ---- the toast: a sale or a giveaway with Undo for 8 s, or a message ----
	type Notice = { text: string; saleId?: string; giveawayId?: string; tone: 'info' | 'warning' };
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
				n.saleId || n.giveawayId ? 8000 : 5000
			);
	}
	$effect(() => () => clearTimeout(noticeTimer));

	/**
	 * Undo takes a sale or giveaway off the queue if it hasn't been sent; otherwise it queues an
	 * undo, which the server may refuse once the undo window has passed.
	 */
	let undoing = $state(false);
	async function undo(n: Notice) {
		const target = n.saleId ?? n.giveawayId;
		if (undoing || !target) return;
		// When it was tapped: an undo that syncs late still counts from the tap.
		const at = Date.now();
		undoing = true;
		try {
			dropped.add(target);
			if (!(await dropPending(target))) {
				dropped.delete(target);
				await enqueue(
					n.saleId
						? { kind: 'undo', id: newId(), saleId: n.saleId, at }
						: { kind: 'undoGiveaway', id: newId(), giveawayId: target, at }
				);
			}
			show({ text: n.saleId ? 'Sale undone' : 'Giveaway undone', tone: 'info' });
		} catch {
			show({ text: 'Not undone on this device - try again', tone: 'warning' });
		} finally {
			undoing = false;
		}
	}

	// A note from another /sell page, such as Saved leftovers.
	$effect(() => {
		const text = sellFlash.text;
		if (text) {
			sellFlash.text = null;
			show({ text, tone: 'info' });
		}
	});

	// ---- the till: asked for its starting cash between sales, once per visit until it has one ----
	const deviceToday = $derived(todayYmd(data.timezone, new Date()));
	const tillKey = $derived(deviceTillKey(event, deviceToday));
	/** Tills skipped on this visit; a fresh visit to the screen asks again. */
	const skipped = new SvelteSet<string>();
	const askStart = $derived(
		hydrated &&
			shouldAskStart({
				key: tillKey,
				hasEvent: !!event,
				// Cached data from before the till existed has no `tills`.
				started: tillStarted(
					tillKey,
					data.tills ?? [],
					shownEntries(),
					ev.stale,
					rememberedTills(deviceToday)
				),
				skipped,
				cartEmpty: lines.length === 0,
				choosing: ev.needsChoice,
				stale: ev.stale
			})
	);

	let sideHeight = $state(0);
	let lineSheet = $state<HTMLElement>();
	$effect(() => {
		if (openLine) void tick().then(() => lineSheet?.focus());
	});
</script>

<svelte:head><title>Selling</title></svelte:head>

<div class="screen" style:--side-h="{sideHeight}px">
	<div
		class="grid"
		class:samples
		data-hydrated={hydrated ? 'true' : undefined}
		data-pending={hydrated ? waiting : undefined}
	>
		{#if event && menuIds.length > 0}
			<div class="menubar">
				<b class="evname">{event.name}</b>
				<div class="seg" role="group" aria-label="Products shown">
					<button type="button" aria-pressed={!showAll} onclick={() => (showAll = false)}>
						Menu · {menuIds.length}
					</button>
					<button type="button" aria-pressed={showAll} onclick={() => (showAll = true)}>
						All products
					</button>
				</div>
			</div>
		{/if}
		{#each shown as p (p.id)}
			{@const n = inCart.get(p.id) ?? 0}
			{@const held = (p as { held?: number }).held ?? 0}
			{@const free = freeStock(p.fresh, p.frozen, held)}
			{@const fresh = free.freeFresh - (taken.get(p.id) ?? 0)}
			{@const left = tileText(fresh, free.freeFrozen, held)}
			{@const offMenu = showAll && menuIds.length > 0 && !onMenu.has(p.id)}
			<button
				type="button"
				class="it"
				class:low={fresh > 0 && fresh <= 3}
				class:out={fresh <= 0}
				class:off-menu={offMenu}
				aria-label="{p.name}, {money(p.priceCents)}, {left}{offMenu ? ', not on menu' : ''}{n
					? `, ${n} in this sale`
					: ''}"
				onclick={() => addProduct(p)}
			>
				{#if n}<span class="ct" aria-hidden="true">{n}</span>{/if}
				<b>{p.name}</b>
				<span class="pr">{money(p.priceCents)}</span>
				<span class="left">{left}</span>
				{#if offMenu}<span class="off">not on menu</span>{/if}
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
					{#if notice.saleId || notice.giveawayId}
						{@const n = notice}
						<button type="button" disabled={undoing} onclick={() => undo(n)}>Undo</button>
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
			posting={saving}
			{samples}
			saleDiscount={saleDiscountRow}
			onpay={pay}
			ongive={give}
			ondiscount={() => (discountFor = 'sale')}
			online={(key) => {
				clearRemoved();
				lineKey = key;
			}}
			onremove={swipeRemove}
			removedText={lastRemoved ? `Removed ${summaryOf([lastRemoved.line])}` : null}
			onundo={undoRemove}
		/>
	</div>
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
		taxOn={tax.mode !== 'off'}
		onclose={() => (otherOpen = false)}
		onadd={(o) => {
			clearRemoved();
			lines.push({ key: `l${++lineSeq}`, kind: 'other', discount: null, ...o });
			otherOpen = false;
		}}
	/>
{/if}

{#if askStart}
	<TillSheet
		mode="start"
		eventId={event?.id ?? null}
		day={deviceToday}
		started={false}
		onskip={() => skipped.add(tillKey)}
		onclose={() => {}}
	/>
{/if}

{#if cashFor}
	{@const c = cashFor}
	<CashSheet
		totalCents={priced.totalCents}
		currency={data.currency}
		posting={saving}
		onclose={() => (cashFor = null)}
		ondone={(received) => void send(c, received)}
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
	.it.off-menu {
		opacity: 0.75;
	}
	.it.out.off-menu {
		opacity: 0.5;
	}
	.off {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	/* The event's name and the Menu | All products switch, across the top of the grid. */
	.menubar {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-width: 0;
	}
	.evname {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.seg {
		display: flex;
		max-width: 100%;
		border: 1px solid var(--border);
		border-radius: 10px;
		overflow: hidden;
	}
	.seg button {
		min-height: 44px;
		min-width: 0;
		padding: 0 0.9rem;
		border: 0;
		border-radius: 0;
		background: var(--bg);
		color: var(--text);
		font-weight: 600;
		white-space: nowrap;
	}
	.seg button + button {
		border-left: 1px solid var(--border);
	}
	.seg button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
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
	/* The cart column scrolls on its own, and only when its content is taller than the screen. */
	.side {
		width: 20rem;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow-y: auto;
	}
	.side > :global(.cart) {
		flex: 1 0 auto;
	}
	.notice-slot {
		position: fixed;
		left: 1rem;
		right: calc(20rem + 1rem);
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
	@media (min-width: 640px) and (max-width: 899px) {
		.side {
			width: 18rem;
		}
		.notice-slot {
			right: calc(18rem + 1rem);
		}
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
