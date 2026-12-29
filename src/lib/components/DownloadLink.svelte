<!-- A link to a file the app makes or has stored. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		href,
		class: className = undefined,
		download = undefined,
		children
	}: { href: string; class?: string; download?: boolean; children: Snippet } = $props();
</script>

<a class={className} {href} {download}>{@render children()}</a>
