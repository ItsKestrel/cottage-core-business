<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import IdleLock from '../lib/components/IdleLock.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{#if data.signedIn}<IdleLock minutes={data.autoLockMinutes} />{/if}
{@render children()}
