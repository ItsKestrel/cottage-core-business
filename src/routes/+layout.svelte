<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import IdleLock from '../lib/components/IdleLock.svelte';
	import { isBakingPath } from '../lib/bake-path';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<!-- The baking view runs its own IdleLock: this one would ping app activity and lock on the
     main time. -->
{#if data.signedIn && !isBakingPath(page.url.pathname)}<IdleLock
		minutes={data.autoLockMinutes}
	/>{/if}
{@render children()}
