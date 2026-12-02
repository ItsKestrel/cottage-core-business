<script lang="ts">
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<div class="events">{@render children()}</div>

<style>
	/* The pieces the event pages share, as on the order pages. */
	.events :global(.btn) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0.4rem 1rem;
		border: 1px solid var(--accent);
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
		text-decoration: none;
		white-space: nowrap;
		box-sizing: border-box;
		cursor: pointer;
	}
	.events :global(.btn.alt) {
		background: var(--surface-alt);
		color: var(--text);
		border-color: var(--border);
	}
	.events :global(.btn:disabled) {
		opacity: 0.5;
		cursor: default;
	}
	.events :global(.dim) {
		color: var(--text-dim);
		font-size: 0.9rem;
	}
</style>
