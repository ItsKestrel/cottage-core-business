<script lang="ts">
	import { onMount } from 'svelte';
	import { themeCookie } from '../theme';

	let dark = $state(false);

	onMount(() => {
		dark = document.documentElement.dataset.theme === 'dark';
	});

	function flip() {
		dark = !dark;
		const t = dark ? 'dark' : 'light';
		document.documentElement.dataset.theme = t;
		document.cookie = themeCookie(t);
	}
</script>

<button type="button" class="theme" aria-pressed={dark} onclick={flip}>Dark mode</button>

<style>
	.theme {
		width: 100%;
		text-align: left;
		background: transparent;
		color: var(--text);
		border: 0;
	}
	.theme[aria-pressed='true'] {
		font-weight: 600;
	}
	@media (pointer: coarse) {
		.theme {
			min-height: 44px;
		}
	}
</style>
