<script lang="ts">
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<div class="orders">{@render children()}</div>

<style>
	/* The pieces every order page shares, from the approved orders mockup. */
	.orders :global(.btn) {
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
	}
	.orders :global(.btn.alt) {
		background: var(--surface-alt);
		color: var(--text);
		border-color: var(--border);
	}
	.orders :global(.btn.warn) {
		background: var(--bg);
		color: var(--danger);
		border-color: var(--border);
	}
	.orders :global(.btn.big) {
		min-height: 52px;
		padding: 0.5rem 1.25rem;
		font-size: 1.05rem;
	}
	.orders :global(.btn:disabled) {
		opacity: 0.5;
		cursor: default;
	}
	.orders :global(.dim) {
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	.orders :global(.card) {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
		min-width: 0;
	}
	.orders :global(.card h2) {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.25rem;
		font-size: 1rem;
	}
	.orders :global(.card h2 .edit) {
		margin-left: auto;
		font-weight: 400;
		font-size: 0.9rem;
	}
	.orders :global(.ln) {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
	}
	.orders :global(.ln:last-child) {
		border-bottom: 0;
	}
	.orders :global(.ln.total) {
		font-size: 1.1rem;
		font-weight: 700;
	}
	.orders :global(.status) {
		display: inline-block;
		border-radius: 999px;
		padding: 0.1rem 0.6rem;
		font-size: 0.85rem;
		font-weight: 700;
		white-space: nowrap;
		background: var(--surface-alt);
		color: var(--text);
	}
	.orders :global(.status.confirmed) {
		background: color-mix(in srgb, var(--accent-2) 18%, var(--bg));
		color: var(--text);
	}
	.orders :global(.status.prepping) {
		background: var(--warn-soft);
		color: var(--text);
	}
	.orders :global(.status.ready) {
		background: color-mix(in srgb, var(--badge-3) 22%, var(--bg));
		color: var(--text);
	}
	.orders :global(.status.cancelled) {
		color: var(--text-dim);
	}
	.orders :global(.overdue) {
		display: inline-block;
		border-radius: 999px;
		padding: 0.1rem 0.6rem;
		font-size: 0.85rem;
		font-weight: 700;
		background: var(--warn-soft);
		color: var(--text);
		border: 1px solid var(--warn);
	}
	.orders :global(.chip) {
		min-height: 44px;
		padding: 0.3rem 0.9rem;
		margin: 0 0.35rem 0.35rem 0;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--bg);
		color: var(--text);
		font-weight: 500;
	}
	.orders :global(.chip[aria-pressed='true']) {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}
	/* A segmented control of radios: the radio covers its label, so the segment is the target. */
	.orders :global(.seg) {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 8px;
		overflow: hidden;
		margin: 0;
		padding: 0;
	}
	.orders :global(.seg label) {
		position: relative;
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		margin: 0;
		cursor: pointer;
	}
	.orders :global(.seg label + label) {
		border-left: 1px solid var(--border);
	}
	.orders :global(.seg input) {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.orders :global(.seg label:has(input:checked)) {
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}
	.orders :global(.seg label:has(input:focus-visible)) {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.orders :global(.lbl) {
		display: block;
		margin-bottom: 0.25rem;
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	.orders :global(.sheet-wrap) {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		background: rgb(0 0 0 / 0.3);
	}
	.orders :global(.sheet) {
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
	.orders :global(.sheet h2) {
		margin: 0 0 0.75rem;
		font-size: 1.15rem;
	}
	.orders :global(.sheet .acts) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.orders :global(.sheet .acts .grow) {
		flex: 1;
	}
	@media (min-width: 640px) {
		.orders :global(.sheet-wrap) {
			align-items: center;
		}
		.orders :global(.sheet) {
			border-radius: 12px;
		}
	}
</style>
