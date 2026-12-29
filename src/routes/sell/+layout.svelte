<script lang="ts">
	import { applyAction, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { enhance } from '../../lib/backend/enhance';
	import { todayYmd } from '../../lib/dates';
	import type { TodayEvent } from '../../lib/event-pick';
	import { newId } from '../../lib/new-id';
	import LockButton from '../../lib/components/LockButton.svelte';
	import { platform } from '../../lib/impl/platform';
	import { checkConnection, enqueue, seller, syncNow } from '../../lib/offline/seller.svelte';
	import type { TaxSetup } from '../../lib/sale-math';
	import { shownEntries, todaySales } from './estimate.svelte';
	import { choose, currentEvent, loadPick, rememberStarted } from './event.svelte';
	import { sellMode } from './mode.svelte';
	import SyncPill from './SyncPill.svelte';
	import SyncSheet from './SyncSheet.svelte';
	import TillSheet from './TillSheet.svelte';
	import { deviceTillKey, rememberedTills, tillStarted } from '../../lib/offline/till';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	/** The selling screen's own data feeds the bar; other /sell pages show just its ends. */
	const screen = $derived(
		page.route.id === '/sell'
			? (page.data as {
					events: TodayEvent[];
					today: string;
					timezone: string;
					defaultTax: TaxSetup;
					todayCount: number;
					products: { id: string; name: string }[];
					tills?: { key: string; started: boolean }[];
				})
			: null
	);
	const names = $derived(new Map((screen?.products ?? []).map((p) => [p.id, p.name])));

	// The pill's text depends on the time, so it is re-rendered without other activity.
	let now = $state(Date.now());
	onMount(() => {
		const tickTimer = setInterval(() => (now = Date.now()), 15_000);
		const check = () => void checkConnection();
		const checkTimer = setInterval(check, 30_000);
		window.addEventListener('online', check);
		window.addEventListener('offline', check);
		check();
		return () => {
			clearInterval(tickTimer);
			clearInterval(checkTimer);
			window.removeEventListener('online', check);
			window.removeEventListener('offline', check);
		};
	});
	let syncOpen = $state(false);

	// The till: works with no signal, like a sale.
	let tillOpen = $state(false);
	const till = $derived.by(() => {
		if (!screen || !ev) return null;
		const day = todayYmd(screen.timezone, new Date(now));
		const key = deviceTillKey(ev.event, day);
		return {
			eventId: ev.event?.id ?? null,
			day,
			started: tillStarted(key, screen.tills ?? [], shownEntries(), ev.stale, rememberedTills(day))
		};
	});

	// With no signal, End of day, Exit, Lock and the total would fail: say so instead.
	let needsConnection = $state(false);
	let needsTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(needsTimer));
	/** True (and the warning shown) when the step needs a connection the device hasn't got. */
	function offline(e?: Event): boolean {
		if (seller.connection !== 'offline') return false;
		e?.preventDefault();
		needsConnection = true;
		clearTimeout(needsTimer);
		needsTimer = setTimeout(() => (needsConnection = false), 4_000);
		return true;
	}
	onMount(loadPick);
	// The screen stays on while selling (a no-op without the Wake Lock API or HTTPS).
	onMount(() => platform.keepAwake());
	// The event comes from this device's pick, so it works with no signal.
	const ev = $derived(screen ? currentEvent(screen, shownEntries()) : null);
	// Sales saved on this device count at once, before they reach the server.
	const count = $derived(screen && ev ? todaySales(screen, ev.stale) : 0);

	// Today's total, after the PIN of a user with Money: shown for 60 s, or until the count changes (a sale
	// or an Undo), and never kept anywhere.
	const SHOW_MS = 60_000;
	let totalText = $state<string | null>(null);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	let shownAtCount = -1;
	$effect(() => {
		if (totalText !== null && count !== shownAtCount) totalText = null;
	});
	$effect(() => () => clearTimeout(hideTimer));

	// Which event: asked on the first visit when two or more are on today, and from the event name.
	let chooserOpen = $state(false);
	const showChooser = $derived(!!screen && (chooserOpen || !!ev?.needsChoice));
	function pick(id: string) {
		if (!screen) return;
		choose(id, screen.today);
		closeChooser();
	}
	function closeChooser() {
		chooserOpen = false;
		naming = false;
		newName = '';
		startError = false;
	}

	// New event: saved on this device like a sale and synced when there is a signal, so it works
	// the same with none. The rest is filled in later in Events.
	let naming = $state(false);
	let newName = $state('');
	let starting = $state(false);
	/** The device couldn't keep the event (storage blocked or full): say so, offer the list. */
	let startError = $state(false);
	let nameInput = $state<HTMLInputElement>();
	async function openNaming() {
		startError = false;
		naming = true;
		await tick();
		nameInput?.focus();
	}
	async function startEvent(e: SubmitEvent) {
		e.preventDefault();
		const name = newName.trim();
		if (!screen || !name || starting) return;
		starting = true;
		try {
			const id = newId();
			// The device's business day, which the pick is checked against.
			const day = todayYmd(screen.timezone, new Date());
			// Queued before any sale for it, so the server makes it first.
			try {
				await enqueue({ kind: 'event', id, name, date: day, createdAt: Date.now() });
			} catch {
				startError = true;
				naming = false;
				return;
			}
			// Kept apart from the queue, so the pick holds even if the data after sync is older.
			rememberStarted({ day, id, name });
			choose(id, day);
			closeChooser();
			void syncNow();
		} finally {
			starting = false;
		}
	}

	let pinOpen = $state(false);
	let pin = $state('');
	let pinMessage = $state<string | null>(null);
	let revealing = $state(false);
	let pinInput = $state<HTMLInputElement>();

	async function openPin() {
		pin = '';
		pinMessage = null;
		pinOpen = true;
		await tick();
		pinInput?.focus();
	}

	const reveal: SubmitFunction = () => {
		revealing = true;
		return async ({ result }) => {
			try {
				if (result.type === 'success' && typeof result.data?.todayTotalText === 'string') {
					totalText = result.data.todayTotalText;
					shownAtCount = count;
					clearTimeout(hideTimer);
					hideTimer = setTimeout(() => (totalText = null), SHOW_MS);
					pinOpen = false;
				} else if (result.type === 'failure') {
					const left = Number(result.data?.remaining);
					pinMessage = `${result.data?.revealMessage ?? 'Wrong PIN'}. ${left} ${left === 1 ? 'try' : 'tries'} left.`;
					pin = '';
				} else await applyAction(result);
			} finally {
				revealing = false;
			}
		};
	};
</script>

<!-- No link preloading in Selling mode: a hover must never reach the server's enter step. -->
<div class="sell" class:fit={page.route.id === '/sell'} data-sveltekit-preload-data="off">
	<header class="bar">
		<strong class="title">Selling</strong>
		{#if screen}
			<button type="button" class="pill" onclick={() => (chooserOpen = true)}>
				{ev?.event?.name ?? 'No event'}
			</button>
		{/if}
		<span class="grow"></span>
		{#if screen}
			<span class="brk"></span>
			<span class="pill today">
				<span>Today: {count} {count === 1 ? 'sale' : 'sales'}</span>
				{#if data.canSeeTotal}
					<span aria-hidden="true">·</span>
					<button
						type="button"
						class="total"
						aria-label={totalText ? `Today's total ${totalText}` : "Show today's total"}
						onclick={() => (totalText ? (totalText = null) : offline() || openPin())}
					>
						{totalText ?? '$ ••••'}
					</button>
				{/if}
			</span>
		{/if}
		{#if screen}
			<button
				type="button"
				class="pill samples"
				class:on={sellMode.samples}
				aria-pressed={sellMode.samples}
				onclick={() => (sellMode.samples = !sellMode.samples)}
			>
				Samples
			</button>
			<a class="pill eod" href="/sell/leftovers" onclick={offline}>End of day</a>
			<button type="button" class="pill till" onclick={() => (tillOpen = true)}>Till</button>
		{/if}
		<span class="syncslot" class:row2={!!screen}>
			<SyncPill {now} onopen={() => (syncOpen = true)} />
		</span>
		<LockButton class="pill lock" onsubmit={offline} />
		{#if !data.sellingOnly}<a class="pill" href="/sell/exit" onclick={offline}>Exit</a>{/if}
	</header>
	{#if needsConnection}<p class="needs" role="status">Needs a connection</p>{/if}
	{#if syncOpen}
		<SyncSheet {now} canDiscard={data.canSeeTotal} {names} onclose={() => (syncOpen = false)} />
	{/if}
	{#if tillOpen && till}
		<TillSheet
			mode="till"
			eventId={till.eventId}
			day={till.day}
			started={till.started}
			onclose={() => (tillOpen = false)}
		/>
	{/if}
	<main class:pad={page.route.id !== '/sell'}>{@render children()}</main>
</div>

{#if showChooser}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && !ev?.needsChoice && closeChooser()}
		onkeydown={(e) => e.key === 'Escape' && !ev?.needsChoice && closeChooser()}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="event-h">
			<h2 id="event-h">{naming ? 'New event' : 'Which event?'}</h2>
			{#if naming}
				<form onsubmit={startEvent}>
					<label>
						Name
						<input
							bind:this={nameInput}
							bind:value={newName}
							aria-label="Event name"
							required
							maxlength="100"
							pattern=".*\S.*"
							autocomplete="off"
						/>
					</label>
					<div class="acts">
						<button type="submit" disabled={starting}>Start event</button>
						<button type="button" class="plain" onclick={() => (naming = false)}>Back</button>
					</div>
				</form>
			{:else}
				{#if startError}<p role="alert">Couldn't save the event on this device</p>{/if}
				<div class="choices">
					{#each ev?.events ?? [] as e (e.id)}
						<button type="button" onclick={() => pick(e.id)}>{e.name}</button>
					{/each}
					<button type="button" class="plain" onclick={openNaming}>New event</button>
					<button type="button" class="plain" onclick={() => pick('none')}>No event</button>
				</div>
				{#if !ev?.needsChoice}
					<div class="acts">
						<button type="button" class="plain" onclick={closeChooser}>Cancel</button>
					</div>
				{/if}
			{/if}
		</div>
	</div>
{/if}

{#if pinOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (pinOpen = false)}
		onkeydown={(e) => e.key === 'Escape' && (pinOpen = false)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pin-h">
			<h2 id="pin-h">Today's total</h2>
			<form method="post" action="/sell?/reveal" use:enhance={reveal}>
				{#if pinMessage}<p role="alert">{pinMessage}</p>{/if}
				<label>
					PIN
					<input
						bind:this={pinInput}
						bind:value={pin}
						name="pin"
						type="password"
						inputmode="numeric"
						autocomplete="off"
						required
					/>
				</label>
				<div class="acts">
					<button type="submit" disabled={revealing}>Show</button>
					<button type="button" class="plain" onclick={() => (pinOpen = false)}>Cancel</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<style>
	.sell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
	}
	/*
	 * The selling screen fits the window: the grid scrolls, the cart and pay buttons stay put.
	 * Pinned to the window rather than sized by 100dvh: in an installed app on Android 15 that
	 * unit can measure taller than what shows, and the whole page then scrolled. Pinned, the page
	 * has nothing to scroll.
	 */
	.sell.fit {
		position: fixed;
		inset: 0;
		min-height: 0;
	}
	.sell.fit main {
		min-height: 0;
		overflow: hidden;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.5rem;
		padding: 0.4rem 0.75rem;
		background: var(--accent);
		color: var(--accent-text);
	}
	.title {
		font-size: 1.05rem;
		margin-right: 0.25rem;
	}
	.grow {
		flex: 1;
	}
	.bar > :global(form) {
		margin: 0;
	}
	.pill,
	.bar :global(.pill.lock) {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		box-sizing: border-box;
		padding: 0 0.8rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent-text) 18%, transparent);
		color: var(--accent-text);
		font: inherit;
		font-size: 0.95rem;
		white-space: nowrap;
		text-decoration: none;
		border: 0;
	}
	a.pill,
	button.pill,
	.bar :global(.pill.lock) {
		font-weight: 600;
		cursor: pointer;
	}
	.today {
		gap: 0.35rem;
	}
	.total {
		min-height: 44px;
		padding: 0 0.4rem;
		margin-right: -0.4rem;
		background: transparent;
		color: inherit;
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.02em;
	}
	.brk {
		display: none;
	}
	.syncslot {
		display: flex;
		min-width: 0;
	}
	.needs {
		margin: 0;
		padding: 0.4rem 0.75rem;
		background: var(--warn-soft);
		color: var(--warn);
		font-weight: 600;
	}
	.pill.on {
		background: var(--warn);
		color: var(--bg);
	}
	.choices {
		display: grid;
		gap: 0.5rem;
		margin: 0;
	}
	/*
	 * Phones: the ends of the bar stay on one row, today's count goes on the next. Till stays on
	 * the first row, beside Lock: the second has no room left for it.
	 */
	@media (max-width: 639px) {
		.brk {
			display: block;
			order: 9;
			flex-basis: 100%;
			height: 0;
		}
		.today,
		.samples,
		.eod,
		.syncslot.row2 {
			order: 10;
		}
		.bar {
			column-gap: 0.3rem;
		}
		.samples,
		.eod,
		.today {
			padding: 0 0.5rem;
			font-size: 0.8rem;
		}
		.today {
			gap: 0.25rem;
		}
		.total {
			padding: 0 0.3rem;
			margin-right: -0.3rem;
		}
		/* End of day goes onto two lines, and the connection pill takes the rest of the row. */
		.eod {
			max-width: 4.6em;
			white-space: normal;
			line-height: 1.1;
			text-align: center;
		}
		.syncslot.row2 {
			flex: 1 1 0;
			min-width: 44px;
		}
	}
	main {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	main.pad {
		padding: 1rem;
	}
	.sell :global(.sheet-wrap),
	.sheet-wrap {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		background: rgb(0 0 0 / 0.3);
	}
	.sell :global(.sheet),
	.sheet {
		width: 100%;
		max-width: 28rem;
		max-height: 90vh;
		overflow-y: auto;
		box-sizing: border-box;
		padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
		border-radius: 12px 12px 0 0;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 -4px 14px rgb(0 0 0 / 0.12);
	}
	.sell :global(.sheet h2),
	.sheet h2 {
		margin: 0 0 0.75rem;
		font-size: 1.15rem;
	}
	.sell :global(.sheet .acts),
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.sell :global(.sheet button.plain),
	.plain {
		background: var(--surface-alt);
		color: var(--text);
	}
	@media (min-width: 640px) {
		.sell :global(.sheet-wrap),
		.sheet-wrap {
			align-items: center;
		}
		.sell :global(.sheet),
		.sheet {
			border-radius: 12px;
		}
	}
</style>
