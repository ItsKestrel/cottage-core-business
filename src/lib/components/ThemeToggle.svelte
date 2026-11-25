<script lang="ts">
	import { onMount } from 'svelte';
	import { themeState, initThemeState, flipTheme } from '../theme-state.svelte';

	onMount(initThemeState);
</script>

<button type="button" class="theme" aria-pressed={themeState.dark} onclick={flipTheme}>
	<span>Dark mode</span>
	<span class="track" aria-hidden="true"><span class="knob"></span></span>
	<span class="state" aria-hidden="true">{themeState.dark ? 'On' : 'Off'}</span>
</button>

<style>
	.theme {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		text-align: left;
		background: transparent;
		color: var(--text);
		border: 0;
	}
	.theme[aria-pressed='true'] {
		font-weight: 600;
	}
	.track {
		margin-left: auto;
		position: relative;
		flex: none;
		width: 2rem;
		height: 1.1rem;
		border: 1px solid var(--text-dim);
		border-radius: 999px;
		background: transparent;
	}
	.knob {
		position: absolute;
		top: 2px;
		left: 2px;
		width: calc(1.1rem - 6px);
		height: calc(1.1rem - 6px);
		border-radius: 50%;
		background: var(--text-dim);
	}
	.theme[aria-pressed='true'] .track {
		background: var(--accent);
		border-color: var(--accent);
	}
	.theme[aria-pressed='true'] .knob {
		left: auto;
		right: 2px;
		background: var(--accent-text);
	}
	.state {
		min-width: 1.6rem;
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	@media (pointer: coarse) {
		.theme {
			min-height: 44px;
		}
	}
</style>
