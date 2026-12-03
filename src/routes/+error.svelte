<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.error?.message ?? 'Error'}</title></svelte:head>

<main class="wrap">
	<h1>{page.error?.message}</h1>
	{#if page.error?.detail}<p class="dim">{page.error.detail}</p>{/if}
	{#if page.error?.back}
		<a class="back" href={page.error.back.href}>← {page.error.back.label}</a>
	{:else}
		<a class="back" href="/">← Home</a>
	{/if}
</main>

<style>
	.wrap {
		max-width: 36rem;
		margin: 0 auto;
		padding: 2rem 1rem;
	}
	h1 {
		font-size: 1.3rem;
	}
	.dim {
		color: var(--text-dim);
	}
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
