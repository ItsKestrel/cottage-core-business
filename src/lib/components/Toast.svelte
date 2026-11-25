<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { toast } from '../toast.svelte';

	// A warning toast belongs to the page it was shown on. Cleared before the next page mounts,
	// so a toast that page shows as it opens (after saving) is kept.
	beforeNavigate(({ from, to }) => {
		if (to && from?.url.pathname !== to.url.pathname && toast.current?.tone === 'warning')
			toast.dismiss();
	});
</script>

<!-- The live region is always there so a new toast is announced; the toast itself is the status. -->
<div class="region" aria-live="polite">
	{#if toast.current}
		{@const t = toast.current}
		<div class="toast" class:warning={t.tone === 'warning'} role="status" aria-live="polite">
			<div class="body">
				<p class="message">{t.message}</p>
				{#if t.details?.length}
					<ul>
						{#each t.details as d, i (i)}<li>{d}</li>{/each}
					</ul>
				{/if}
			</div>
			{#if t.tone === 'warning'}
				<button type="button" onclick={() => toast.dismiss()}>Dismiss</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.region {
		position: fixed;
		left: 1rem;
		right: 1rem;
		/* Above the phone tab bar (56px) and the safe area. */
		bottom: calc(56px + env(safe-area-inset-bottom) + 0.75rem);
		z-index: 50;
		display: flex;
		justify-content: center;
		pointer-events: none;
	}
	.toast {
		pointer-events: auto;
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		width: 100%;
		max-width: 32rem;
		box-sizing: border-box;
		padding: 0.75rem 1rem;
		border-radius: 8px;
		background: var(--text);
		color: var(--bg);
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
		overflow-wrap: anywhere;
	}
	.toast.warning {
		background: var(--warn-soft);
		color: var(--text);
		border: 1px solid var(--warn);
		border-left-width: 4px;
	}
	.body {
		flex: 1;
		min-width: 0;
	}
	.message {
		margin: 0;
		font-weight: 600;
	}
	ul {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}
	button {
		flex-shrink: 0;
		min-height: 44px;
		min-width: 44px;
		background: transparent;
		color: inherit;
		border: 1px solid currentColor;
	}
	@media (min-width: 900px) {
		.region {
			bottom: 1.5rem;
			left: 13.5rem;
			right: 1.5rem;
		}
	}
</style>
