<!-- A photo the app has stored, by the path it is served at. -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { HTMLImgAttributes } from 'svelte/elements';
	import { followImage } from '../image-source';
	import { transport } from '../impl/transport';

	let {
		src,
		alt,
		version = 0,
		...rest
	}: Omit<HTMLImgAttributes, 'src'> & {
		src: string;
		alt: string;
		/** Change it when the photo at the same path has been replaced. */
		version?: number;
	} = $props();

	let shown = $state<string | null>(null);
	const image = followImage(transport, (s) => (shown = s));
	// Here as well as in the effect: effects don't run while the server draws the page.
	untrack(() => image.show(src, version));
	$effect.pre(() => {
		const [path, v] = [src, version];
		untrack(() => image.show(path, v));
	});
	onDestroy(image.stop);
</script>

{#if shown !== null}
	{#key version}<img {...rest} src={shown} {alt} />{/key}
{/if}
