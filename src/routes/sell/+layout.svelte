<script lang="ts">
	import { applyAction, enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	/** The selling screen's own data feeds the bar; other /sell pages show just its ends. */
	const screen = $derived(
		page.route.id === '/sell'
			? (page.data as { event?: { name: string } | null; todayCount?: number })
			: null
	);
	const count = $derived(screen?.todayCount ?? 0);

	// Today's total, after an owner's PIN: shown for 60 s, or until the count changes (a sale
	// or an Undo), and never kept anywhere.
	const SHOW_MS = 60_000;
	let totalText = $state<string | null>(null);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	let shownAtCount = -1;
	$effect(() => {
		if (totalText !== null && count !== shownAtCount) totalText = null;
	});
	$effect(() => () => clearTimeout(hideTimer));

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

<div class="sell" class:fit={page.route.id === '/sell'}>
	<header class="bar">
		<strong class="title">Selling</strong>
		{#if screen}
			<span class="pill">{screen.event?.name ?? 'No event'}</span>
		{/if}
		<span class="grow"></span>
		{#if screen}
			<span class="brk"></span>
			<span class="pill today">
				<span>Today: {count} {count === 1 ? 'sale' : 'sales'}</span>
				{#if data.role === 'owner'}
					<span aria-hidden="true">·</span>
					<button
						type="button"
						class="total"
						aria-label={totalText ? `Today's total ${totalText}` : "Show today's total"}
						onclick={() => (totalText ? (totalText = null) : openPin())}
					>
						{totalText ?? '$ ••••'}
					</button>
				{/if}
			</span>
		{/if}
		<!-- Stage 7 puts the offline pill (and unsynced count) here. -->
		<form method="post" action="/lock"><button type="submit" class="pill">Lock</button></form>
		{#if data.role === 'owner'}<a class="pill" href="/sell/exit">Exit</a>{/if}
	</header>
	<main class:pad={page.route.id !== '/sell'}>{@render children()}</main>
</div>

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
	/* The selling screen fits the window: the grid scrolls, the cart and pay buttons stay put. */
	.sell.fit {
		height: 100dvh;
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
	.bar form {
		margin: 0;
	}
	.pill {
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
	button.pill {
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
	/* Phones: the ends of the bar stay on one row, today's count goes on the next. */
	@media (max-width: 639px) {
		.brk {
			display: block;
			order: 9;
			flex-basis: 100%;
			height: 0;
		}
		.today {
			order: 10;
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
