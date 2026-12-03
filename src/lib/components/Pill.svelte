<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		tone = 'warn',
		gap = 'none',
		children
	}: {
		/** warn: a state to act on (Low, Size needed); muted: a plain label (Prep kit, Ingredient). */
		tone?: 'warn' | 'muted';
		/** Space beside the pill when it sits inline with text. */
		gap?: 'none' | 'before' | 'after';
		children: Snippet;
	} = $props();
</script>

<span class="pill {tone} gap-{gap}">{@render children()}</span>

<style>
	.pill {
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
		white-space: nowrap;
	}
	.muted {
		border-color: var(--border);
		color: var(--text-dim);
	}
	.gap-before {
		margin-left: 0.25rem;
	}
	.gap-after {
		margin-right: 0.25rem;
	}
</style>
