<!-- A link to a file the app makes or has stored. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { platform } from '../impl/platform';

	let {
		href,
		class: className = undefined,
		download = undefined,
		children
	}: { href: string; class?: string; download?: boolean; children: Snippet } = $props();

	let failed = $state(false);

	const save = platform.saveFile;
	const onclick = save
		? async (e: MouseEvent) => {
				e.preventDefault();
				failed = false;
				try {
					await save(href);
				} catch {
					failed = true;
				}
			}
		: undefined;
</script>

<!-- `download` is written empty: any other value would be the saved file's name. -->
<a class={className} {href} download={download ? '' : undefined} {onclick}>{@render children()}</a>
{#if failed}<span role="alert">Couldn't save the file</span>{/if}
