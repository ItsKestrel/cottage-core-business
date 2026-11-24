<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.title}</title></svelte:head>

<h1>{data.title}</h1>
<p>{data.title} arrives in a later stage.</p>
<p><a href="/">Back to Home</a></p>
