<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import IdleLock from '../lib/components/IdleLock.svelte';
	import { isBakingPath } from '../lib/bake-path';
	import { startSync } from '../lib/offline/seller.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// Tells the early-submit guard in app.html that forms can now be handled.
	onMount(() => {
		document.documentElement.dataset.hydrated = '';
	});

	// Sales saved on this device drain from any page, even locked, not only from Selling mode.
	const hasUser = $derived(data.hasUser);
	$effect(() => {
		if (hasUser) return startSync();
	});
</script>

<!-- Make pages run their own IdleLock: this one would ping app activity and lock on the
     main time. -->
{#if data.signedIn && !isBakingPath(page.url.pathname)}<IdleLock
		minutes={data.autoLockMinutes}
	/>{/if}
{@render children()}
