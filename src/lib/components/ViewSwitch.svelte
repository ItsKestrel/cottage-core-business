<script lang="ts">
	import type { ViewPref } from '../view-pref';

	type Props = {
		view?: ViewPref;
		/** Called after a click changes the view, such as to remember it. */
		onchange?: (v: ViewPref) => void;
	};

	let { view = $bindable('list'), onchange }: Props = $props();

	function set(v: ViewPref) {
		view = v;
		onchange?.(v);
	}
</script>

<div class="toggle" role="group" aria-label="Ingredients view">
	<button type="button" aria-pressed={view === 'list'} onclick={() => set('list')}>List</button>
	<button type="button" aria-pressed={view === 'grouped'} onclick={() => set('grouped')}>
		Grouped
	</button>
</div>

<style>
	/* The mockup's segmented toggle: two plain segments, the chosen one filled. */
	.toggle {
		display: inline-flex;
		flex: none;
		border: 1px solid var(--border);
		border-radius: 6px;
		overflow: hidden;
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}
	button {
		min-height: 30px;
		padding: 0.25rem 0.7rem;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-weight: 500;
	}
	button + button {
		border-left: 1px solid var(--border);
	}
	button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
	}
	button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -4px;
	}
	button[aria-pressed='true']:focus-visible {
		outline-color: var(--accent-text);
	}
	@media (pointer: coarse) {
		button {
			min-height: 44px;
			padding: 0.25rem 1rem;
		}
	}
</style>
