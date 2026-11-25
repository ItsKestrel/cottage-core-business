<script lang="ts">
	import AppShell from '../../lib/components/AppShell.svelte';
	import Toast from '../../lib/components/Toast.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();
</script>

<AppShell businessName={data.businessName} displayName={data.displayName}>
	{@render children()}
</AppShell>
<Toast />
