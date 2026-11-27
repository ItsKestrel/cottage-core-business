<script lang="ts">
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();
</script>

<div class="sell">
	<header>
		<strong>{data.businessName}</strong>
		<div class="acts">
			<form method="post" action="/lock"><button type="submit">Lock</button></form>
			{#if data.role === 'owner'}<a class="exit" href="/sell/exit">Exit</a>{/if}
		</div>
	</header>
	<main>{@render children()}</main>
</div>

<style>
	.sell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.5rem 1rem;
		background: var(--surface-alt);
	}
	.acts {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.exit {
		min-height: 44px;
		display: flex;
		align-items: center;
		padding: 0 1rem;
		border-radius: 6px;
		background: var(--accent-soft);
		color: var(--text);
		text-decoration: none;
		font-weight: 600;
	}
	main {
		flex: 1;
		padding: 1rem;
	}
</style>
