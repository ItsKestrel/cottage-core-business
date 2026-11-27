<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import IdleLock from '../lib/components/IdleLock.svelte';
	import { isBakingPath } from '../lib/bake-path';
	import { startSync } from '../lib/offline/seller.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// Sales saved on this device drain from any page, even locked, not only from Selling mode.
	const hasUser = $derived(data.hasUser);
	$effect(() => {
		if (hasUser) return startSync();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<!-- Make pages run their own IdleLock: this one would ping app activity and lock on the
     main time. -->
{#if data.signedIn && !isBakingPath(page.url.pathname)}<IdleLock
		minutes={data.autoLockMinutes}
	/>{/if}
{@render children()}
