<script lang="ts">
	import { onMount } from 'svelte';
	import AppShell from '../../lib/components/AppShell.svelte';
	import IdleLock from '../../lib/components/IdleLock.svelte';
	import Toast from '../../lib/components/Toast.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// Keep the screen on where the browser allows. Any failure is ignored.
	onMount(() => {
		let sentinel: WakeLockSentinel | null = null;
		let gone = false;
		const drop = (x: WakeLockSentinel | null | undefined) => void x?.release().catch(() => {});
		async function request() {
			if (gone) return;
			// One lock at a time: let go of the old one before asking again.
			drop(sentinel);
			sentinel = null;
			try {
				const s = await navigator.wakeLock?.request('screen');
				// A request still pending at destroy, or overtaken by a newer one, releases itself.
				if (gone || sentinel) drop(s);
				else sentinel = s ?? null;
			} catch {
				// ignore
			}
		}
		function visibility() {
			if (document.visibilityState === 'visible') void request();
		}
		void request();
		document.addEventListener('visibilitychange', visibility);
		return () => {
			gone = true;
			document.removeEventListener('visibilitychange', visibility);
			drop(sentinel);
			sentinel = null;
		};
	});
</script>

<IdleLock minutes={data.lockMinutes} pingUrl="/make/keepalive" />

<!-- No link preloading: a preload of an app page is an app-area request, and once the main
     auto-lock time has passed it would lock the session under a baker who never left. -->
<div class="nopreload" data-sveltekit-preload-data="off">
	<AppShell
		businessName={data.businessName}
		displayName={data.displayName}
		openOrders={data.openOrders}
	>
		<main class="make">
			{@render children()}
		</main>
	</AppShell>
</div>

<Toast />

<style>
	.nopreload {
		display: contents;
	}
	.make {
		max-width: 40rem;
		margin: 0 auto;
		padding: 0.5rem 1rem 8rem;
		overflow-wrap: anywhere;
	}
	.make :global(.back) {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--accent);
		text-decoration: none;
		font-size: 0.95rem;
	}
	.make :global(h1) {
		font-family: var(--font-recipe);
		margin: 0.1rem 0;
	}
	.make :global(.meta) {
		margin: 0 0 0.75rem;
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	.make :global(.btn) {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		box-sizing: border-box;
		min-height: 44px;
		margin-top: 0.5rem;
		padding: 0.6rem 1rem;
		border: 1.5px solid var(--accent);
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-text);
		font: inherit;
		font-weight: 600;
		text-align: center;
		text-decoration: none;
		cursor: pointer;
	}
	.make :global(.btn.ghost) {
		background: transparent;
		color: var(--accent);
	}
	.make :global(.btn:disabled) {
		opacity: 0.6;
		cursor: default;
	}
	.make :global(.note) {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.make :global(.tag) {
		flex: none;
		font-size: 0.75rem;
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		color: var(--accent-2);
		background: color-mix(in srgb, var(--accent-2) 14%, transparent);
	}
	.make :global(.tag.freezer) {
		color: var(--badge-3);
		background: color-mix(in srgb, var(--badge-3) 16%, transparent);
	}
	.make :global(.tag.pantry) {
		color: var(--accent);
		background: var(--accent-soft);
	}
	.make :global(.seg) {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 6px;
		overflow: hidden;
	}
	.make :global(.seg label) {
		position: relative;
		/* The global label margin would leave the highlight short of the control. */
		margin: 0;
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 0 0.7rem;
		cursor: pointer;
		font-size: 0.9rem;
	}
	/* The radio covers its label, so the whole segment is its tap target. */
	.make :global(.seg input) {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.make :global(.seg label:has(input:checked)) {
		background: var(--accent);
		color: var(--accent-text);
	}
	.make :global(.seg label:has(input:focus-visible)) {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.make :global(.sheet-wrap) {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		background: rgb(0 0 0 / 0.3);
	}
	.make :global(.sheet) {
		width: 100%;
		max-width: 40rem;
		max-height: 90vh;
		overflow-y: auto;
		box-sizing: border-box;
		padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
		border-radius: 12px 12px 0 0;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 -4px 14px rgb(0 0 0 / 0.12);
	}
	.make :global(.sheet h2) {
		margin: 0 0 0.5rem;
		font-size: 1.1rem;
	}
	.make :global(.field) {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin: 0.75rem 0;
	}
	.make :global(.inp) {
		width: 7rem;
		min-height: 40px;
		box-sizing: border-box;
		padding: 0.4rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		font: inherit;
		text-align: right;
	}
	/* An amount input with its unit after it, kept on one line. */
	.make :global(.amt) {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		white-space: nowrap;
	}
	.make :global(.err) {
		color: var(--warn);
		font-weight: 600;
		margin: 0.25rem 0;
	}
	@media (pointer: coarse) {
		.make :global(.seg label),
		.make :global(.inp) {
			min-height: 44px;
		}
	}
</style>
